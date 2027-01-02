/**
 * Copies a chat's folder before and after each turn, so that the user can see and undo what the turn changed. An engine
 * only says when a turn begins and ends. So this works with every agent, and sees what its commands changed too.
 *
 * Invariants:
 * - A turn goes on without copies when they cannot be made. The reason is kept for the user.
 * - What happened in the folder during a turn counts as the turn's, whoever did it. When DRAM knows of another chat
 *   there, it says so.
 * - Nothing is undone while an agent works in the folder.
 * - A turn that was cut off because DRAM closed is recorded at the next start, before anything else looks at its folder.
 */
import { createHash } from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import { inReadingOrder } from '../../shared/changed-files.js';
import type { ChangesOverview, CopyNews, FileLines, TurnChanges, TurnNews, UndoResult } from '../../shared/types/changes.js';
import { CopyStore, folderSize, inBatches } from './copy-store.js';
import type { Copy } from './copy-store.js';
import { createGit, findGit } from './git-run.js';
import { folderKey, MAX_AGE_MS, MAX_STORE_BYTES, NoCopies, overlaps, refusal, TAKE_TIMEOUT_MS } from './limits.js';
import { readOpenTurns, readTurns, treesOf, writeOpenTurns, writeTurns } from './turn-records.js';
import type { OpenTurn, TurnRecord } from './turn-records.js';
import { changesOf, keepFiles, linesOf, movePart, showSpan, spanOf } from './turn-review.js';
import type { Span } from './turn-review.js';
import { putBack } from './undo.js';

const OFF = 'Copies are turned off in Settings, under Workspace.';
const NO_GIT = 'DRAM needs git to keep copies, and did not find it on this computer.';
const FAILED = 'DRAM could not copy the folder. Its log has the details.';
const BUSY = 'An agent works in this folder now. Wait until it is done, or stop it first.';
const STOP_CHECK_MS = 100;
/** A shorter wait needs no words. */
const SAY_AFTER_MS = 1_000;

export interface RecorderDeps {
  /** Where the copies go. */
  place: string;
  /** DRAM's own data, which is never copied. */
  data: string;
  home: string;
  env: NodeJS.ProcessEnv;
  getFolder(chatId: string): Promise<string>;
  isOn(): boolean;
  send(news: TurnNews): void;
  tellCopying(news: CopyNews): void;
  debugLog(...args: any[]): void;
  now?: () => number;
  timeoutMs?: number;
  sayAfterMs?: number;
}

/** What is different now in the files that the turns of some chats changed. */
export interface Work {
  /** The turns that DRAM has copies of. */
  turnIds: string[];
  files: { path: string; kind: 'added' | 'deleted' | 'changed'; added: number | null; removed: number | null; patch: string | null }[];
  /** How many files have a change that was not read, because there are too many. */
  unread: number;
  notCopied: string[];
}

/** Nobody reads more, and each one is a run of git. */
const MAX_PATCHES = 200;

interface Running {
  chatId: string;
  key: string;
  isMixed: boolean;
  isLate: boolean;
  store?: CopyStore;
  before?: Copy;
  problem?: string;
}

const openTurn = (id: string, { chatId, before, isMixed, isLate }: Running): OpenTurn => ({ id, chatId, before: before!, isMixed, isLate });

export class TurnRecorder {
  private deps: RecorderDeps;
  private now: () => number;
  private running = new Map<string, Running>();
  private stores = new Map<string, CopyStore>();
  /** How each chat's last turn left its folder. Work that goes on after the turn starts from there. */
  private ends = new Map<string, Promise<{ store: CopyStore; copy: Copy } | null>>();
  /** Folders that took too long. They would make every message wait. */
  private tooSlow = new Map<string, string>();
  /** Ends when the turns that DRAM's last end cut off are recorded. Never rejects. */
  private recovered: Promise<void> = Promise.resolve();
  private cut: TurnNews[] = [];
  /** Ends when all copies are deleted. */
  private life = new AbortController();

  constructor(deps: RecorderDeps) {
    this.deps = deps;
    this.now = deps.now ?? Date.now;
  }

  // ---- Recording -----------------------------------------------------------

  /** Comes back when the agent may start. Never rejects. */
  async before(chatId: string, turnId: string, isStopped: () => boolean = () => false): Promise<void> {
    const turn: Running = { chatId, key: '', isMixed: false, isLate: false };
    if (!this.deps.isOn()) {
      this.running.set(turnId, { ...turn, problem: OFF });
      return;
    }
    const stop = new AbortController();
    const watch = setInterval(() => { if (isStopped()) stop.abort(new Error('The turn was stopped.')); }, STOP_CHECK_MS);
    let isTold = false;
    const slow = setTimeout(() => {
      isTold = true;
      this.deps.tellCopying({ chatId, id: turnId, isCopying: true });
    }, this.deps.sayAfterMs ?? SAY_AFTER_MS);
    try {
      const folder = await fs.realpath(await this.deps.getFolder(chatId));
      turn.key = folderKey(folder);
      // Work that went on after the last turn, or was cut off, has to be noted before this one starts.
      await this.recovered;
      await this.ends.get(chatId);
      this.begin(turnId, turn);
      const store = await this.storeFor(folder);
      turn.before = await this.take(store, stop.signal);
      turn.store = store;
      await this.noteOpen(store, (open) => [...open, openTurn(turnId, turn)]);
    } catch (err) {
      turn.problem = this.explain(err, 'before', turn.key);
    } finally {
      clearInterval(watch);
      clearTimeout(slow);
      if (isTold) this.deps.tellCopying({ chatId, id: turnId, isCopying: false });
    }
  }

  /** The agent goes on after its turn. What it changed until now is not known apart, so the end of the turn counts. */
  goOn(chatId: string, turnId: string): void {
    const end = this.ends.get(chatId);
    if (!end || !this.deps.isOn()) return;
    const turn: Running = { chatId, key: '', isMixed: false, isLate: true };
    this.running.set(turnId, turn);
    void end.then(async (last) => {
      const key = last && folderKey(last.store.folder);
      // Without the store, its copies are gone too.
      if (!last || !key || this.stores.get(key) !== last.store || !this.running.has(turnId)) {
        this.running.delete(turnId);
        return;
      }
      Object.assign(turn, { key, store: last.store, before: last.copy });
      this.begin(turnId, turn);
      // In the queue at once, so that the end of this work cannot come first.
      await this.noteOpen(last.store, (open) => [...open, openTurn(turnId, turn)]);
    });
  }

  /** Gives how many files the turn changed, or null when that is not known. Never rejects. */
  async after(turnId: string): Promise<number | null> {
    const waiting = this.running.get(turnId);
    if (!waiting) return null;
    if (waiting.isLate) await this.ends.get(waiting.chatId);
    const turn = this.running.get(turnId);
    if (!turn) return null;
    const end = this.finish(turnId, turn);
    this.ends.set(turn.chatId, end);
    const last = await end;
    if (turn.store) await this.noteOpen(turn.store, (open) => open.filter(({ id }) => id !== turnId));
    this.running.delete(turnId);
    return last && last.files;
  }

  private async finish(id: string, turn: Running): Promise<{ store: CopyStore; copy: Copy; files: number } | null> {
    const { chatId, store, before, isLate } = turn;
    try {
      if (!store || !before) throw new NoCopies(turn.problem ?? FAILED);
      const copy = await this.take(store);
      const files = await store.inTurn(async () => {
        const files = (await store.changes(before, copy)).length;
        if (files === 0) return files;
        const turns = await readTurns(store.place);
        await writeTurns(store.place, store.folder, [...turns, { id, chatId, at: this.now(), before, after: copy, files, isMixed: turn.isMixed, isLate, undos: [] }]);
        this.deps.send({ chatId, id, files });
        return files;
      });
      return { store, copy, files };
    } catch (err) {
      const problem = this.explain(err, 'after', turn.key);
      if (this.running.has(id)) this.deps.send({ chatId, id, files: 0, problem });
      return null;
    }
  }

  /** A turn goes on without this note. Then only an end of DRAM during it is lost. */
  private async noteOpen(store: CopyStore, change: (open: OpenTurn[]) => OpenTurn[]): Promise<void> {
    await store.inTurn(async () => writeOpenTurns(store.place, store.folder, change((await readOpenTurns(store.place))?.turns ?? [])))
      .catch((err) => this.deps.debugLog('[Copies] Could not note an open turn:', err.message));
  }

  // ---- After an end of DRAM ------------------------------------------------

  /** Records the turns that were running when DRAM closed. Call it once, at launch, before any turn. */
  recover(): void {
    this.recovered = this.recoverAll().catch((err) => this.deps.debugLog('[Copies] Could not look for turns that were cut off:', err.message));
  }

  /** What `recover` found. Each one is told once. */
  async takeCut(): Promise<TurnNews[]> {
    await this.recovered;
    return this.cut.splice(0);
  }

  private async recoverAll(): Promise<void> {
    for (const name of await fs.readdir(this.deps.place).catch(() => [])) {
      const place = path.join(this.deps.place, name);
      const open = await readOpenTurns(place);
      if (!open) continue;
      try {
        if (this.deps.isOn()) await this.recoverFolder(await fs.realpath(open.folder), place, open.turns);
      } catch (err) {
        this.deps.debugLog(`[Copies] Could not record a turn that was cut off in ${open.folder}:`, err.message);
      }
      // One try. Later, still more of the user's own work would count as the turn's.
      await writeOpenTurns(place, open.folder, []);
    }
  }

  private async recoverFolder(folder: string, place: string, open: OpenTurn[]): Promise<void> {
    const store = await this.storeFor(folder);
    if (store.place !== place) return;
    const copy = await this.take(store);
    await store.inTurn(async () => {
      const turns = await readTurns(place);
      const found: TurnRecord[] = [];
      for (const turn of open) {
        // DRAM can close after the turn was recorded, and before this note was gone.
        if (turns.some(({ id }) => id === turn.id)) continue;
        const files = (await store.changes(turn.before, copy)).length;
        if (files > 0) found.push({ ...turn, at: this.now(), after: copy, files, isMixed: turn.isMixed || open.length > 1, isCut: true, undos: [] });
      }
      if (found.length === 0) return;
      await writeTurns(place, folder, [...turns, ...found]);
      this.cut.push(...found.map(({ chatId, id, files }) => ({ chatId, id, files })));
    });
  }

  private begin(turnId: string, turn: Running): void {
    for (const other of this.running.values()) {
      if (other === turn || other.chatId === turn.chatId || !other.key || !overlaps(other.key, turn.key)) continue;
      other.isMixed = true;
      turn.isMixed = true;
    }
    this.running.set(turnId, turn);
  }

  private async take(store: CopyStore, stop?: AbortSignal): Promise<Copy> {
    const late = AbortSignal.timeout(this.deps.timeoutMs ?? TAKE_TIMEOUT_MS);
    try {
      return await store.inTurn(() => store.take(AbortSignal.any([late, this.life.signal, ...(stop ? [stop] : [])])));
    } catch (err) {
      if (!late.aborted) throw err;
      const problem = "Copying this chat's folder took too long. Name what you do not need in a .gitignore file there, then start DRAM again.";
      this.tooSlow.set(folderKey(store.folder), problem);
      throw new NoCopies(problem);
    }
  }

  private explain(err: any, when: string, key: string): string {
    if (err instanceof NoCopies) return err.message;
    this.deps.debugLog(`[Copies] No copy ${when} a turn in ${key}:`, err.message);
    return FAILED;
  }

  /** Throws `NoCopies` when this folder gets none. */
  private async storeFor(folder: string): Promise<CopyStore> {
    const key = folderKey(folder);
    const reason = refusal(folder, this.deps) ?? this.tooSlow.get(key);
    if (reason) throw new NoCopies(reason);
    const program = await findGit(this.deps.env);
    if (!program) throw new NoCopies(NO_GIT);
    let store = this.stores.get(key);
    if (!store) {
      const name = createHash('sha256').update(key).digest('hex').slice(0, 32);
      store = new CopyStore(folder, path.join(this.deps.place, name), (place, work) => createGit(program, place, work, this.deps.env));
      this.stores.set(key, store);
    }
    return store;
  }

  // ---- Looking and undoing -------------------------------------------------

  async list(chatId: string): Promise<ChangesOverview> {
    if (!this.deps.isOn()) return { turns: [], problem: OFF };
    try {
      const store = await this.storeOf(chatId);
      const turns = (await readTurns(store.place)).filter((turn) => turn.chatId === chatId);
      return { turns: turns.map(({ id, at, files }) => ({ id, at, files })).reverse(), problem: null };
    } catch (err) {
      return { turns: [], problem: err instanceof NoCopies ? err.message : 'DRAM cannot open the folder of this chat.' };
    }
  }

  /** `turnId` can be `ALL_TURNS`, here and below. */
  async show(chatId: string, turnId: string): Promise<TurnChanges> {
    const store = await this.storeOf(chatId);
    return store.inTurn(async () => {
      const turns = await readTurns(store.place);
      return showSpan(store, spanOf(turns, chatId, turnId));
    });
  }

  async lines(chatId: string, turnId: string, file: string): Promise<FileLines> {
    const store = await this.storeOf(chatId);
    return linesOf(store, spanOf(await readTurns(store.place), chatId, turnId), file);
  }

  /** The user looked at these files, or takes that back. `paths` is null for all. */
  async keep(chatId: string, turnId: string, paths: string[] | null, isKept: boolean): Promise<void> {
    const store = await this.storeOf(chatId);
    await store.inTurn(async () => {
      const turns = await readTurns(store.place);
      await keepFiles(store, spanOf(turns, chatId, turnId), paths, isKept);
      await writeTurns(store.place, store.folder, turns);
    });
  }

  /**
   * From before the first turn of these chats until now, so that an undo and later edits count too. All of them work in
   * the folder of the last one. Files that no turn changed are left out.
   */
  async workOf(chatIds: string[], without: string[] = []): Promise<Work> {
    if (!this.deps.isOn()) throw new NoCopies(OFF);
    const store = await this.storeOf(chatIds.at(-1)!);
    const now = await this.take(store);
    return store.inTurn(async () => {
      const turns = (await readTurns(store.place)).filter(({ id, chatId }) => chatIds.includes(chatId) && !without.includes(id));
      if (turns.length === 0) return { turnIds: [], files: [], unread: 0, notCopied: [] };
      const touched = new Set<string>();
      for (const { before, after } of turns) for (const { path: file } of await store.changes(before, after)) touched.add(file);
      const [{ before: start }] = turns;
      const changes = inReadingOrder(await store.changes(start, now)).filter((change) => touched.has(change.path));
      const files = await inBatches(changes.map((change, at) => ({ ...change, at })), async ({ path: file, before, after, added, removed, at }) => {
        const patch = added === null || at >= MAX_PATCHES ? '' : (await store.patch(start.tree, now.tree, file)).text;
        const from = patch.indexOf('\n@@');
        return { path: file, kind: before === null ? 'added' as const : after === null ? 'deleted' as const : 'changed' as const, added, removed, patch: from < 0 ? null : patch.slice(from + 1) };
      });
      return { turnIds: turns.map(({ id }) => id), files, unread: Math.max(0, changes.length - MAX_PATCHES), notCopied: [...new Set([...start.notCopied, ...now.notCopied])] };
    });
  }

  /** `paths` is null for the whole turn. `overwrite` holds the `seen` of each later change that the user agreed to lose. */
  async undo(chatId: string, turnId: string, paths: string[] | null, overwrite: Record<string, string>): Promise<UndoResult> {
    return this.whenQuiet(chatId, turnId, async (store, span, save) => {
      const changes = (await changesOf(store, span)).filter((change) => !paths || paths.includes(change.path));
      const steps = changes.map(({ path: file, before, after }) => ({ path: file, from: after, to: before }));
      return putBack(store, steps, overwrite, async (record) => { span.undos.push(record); await save(); }, this.now);
    });
  }

  /** Undoes one part of a file, or puts it back. `seen` comes from `lines`. */
  async movePart(chatId: string, turnId: string, file: string, part: number, isBack: boolean, seen: string): Promise<UndoResult> {
    return this.whenQuiet(chatId, turnId, (store, span, save) => movePart(store, span, file, part, isBack, seen, save, this.now));
  }

  /** Takes the last undo back. A file that changed since then is left alone. */
  async redo(chatId: string, turnId: string): Promise<UndoResult> {
    return this.whenQuiet(chatId, turnId, async (store, { undos }, save) => {
      const last = undos.at(-1);
      if (!last) return { done: [], left: [] };
      const steps = last.files.map(({ path: file, before, after }) => ({ path: file, from: after, to: before }));
      const result = await putBack(store, steps, {}, async () => { }, this.now);
      // With files left, it stays, so that the user can try those again.
      if (result.left.length === 0) undos.pop();
      await save();
      return result;
    });
  }

  private async whenQuiet(chatId: string, turnId: string, change: (store: CopyStore, span: Span, save: () => Promise<void>) => Promise<UndoResult>): Promise<UndoResult> {
    const store = await this.storeOf(chatId);
    return store.inTurn(async () => {
      const key = folderKey(store.folder);
      if ([...this.running.values()].some((turn) => turn.key && overlaps(turn.key, key))) throw new NoCopies(BUSY);
      const turns = await readTurns(store.place);
      return change(store, spanOf(turns, chatId, turnId), () => writeTurns(store.place, store.folder, turns));
    });
  }

  private async storeOf(chatId: string): Promise<CopyStore> {
    await this.recovered;
    return this.storeFor(await fs.realpath(await this.deps.getFolder(chatId)));
  }

  // ---- Keeping it small ----------------------------------------------------

  size(): Promise<number> {
    return folderSize(this.deps.place);
  }

  async deleteAll(): Promise<void> {
    this.life.abort(new Error('All copies were deleted.'));
    this.life = new AbortController();
    this.running.clear();
    this.ends.clear();
    const stores = [...this.stores.values()];
    this.stores.clear();
    await Promise.all(stores.map((store) => store.inTurn(async () => { })));
    await fs.rm(this.deps.place, { recursive: true, force: true, maxRetries: 3 });
  }

  /** The user deleted the chat. */
  async forgetChat(folder: string, chatId: string): Promise<void> {
    await this.trim(await this.storeFor(await fs.realpath(folder)), (turn) => turn.chatId !== chatId);
  }

  /** Removes what is too old or too much. Once after each start is enough. */
  async cleanUp(): Promise<void> {
    for (const name of await fs.readdir(this.deps.place).catch(() => [])) {
      const place = path.join(this.deps.place, name);
      try {
        const { folder } = JSON.parse(await fs.readFile(path.join(place, 'turns.json'), 'utf8').catch(() => '{}'));
        const program = await findGit(this.deps.env);
        if (typeof folder !== 'string' || !program) continue;
        const store = this.stores.get(folderKey(folder)) ?? new CopyStore(folder, place, (git, work) => createGit(program, git, work, this.deps.env));
        this.stores.set(folderKey(folder), store);
        await this.trim(store, (turn) => turn.at > this.now() - MAX_AGE_MS);
      } catch (err) {
        this.deps.debugLog('[Copies] Could not clean up:', err.message);
      }
    }
  }

  private async trim(store: CopyStore, keep: (turn: TurnRecord) => boolean): Promise<void> {
    await this.recovered;
    return store.inTurn(async () => {
      const all = await readTurns(store.place);
      let turns = all.filter(keep);
      const isInUse = () => [...this.running.values()].some((turn) => turn.store === store || turn.key === folderKey(store.folder));
      const isTooBig = async () => await store.size() > MAX_STORE_BYTES;
      if (turns.length === all.length && !await isTooBig()) return;
      for (;;) {
        // A turn that runs now needs its first copy, which is not in the list yet.
        if (isInUse()) return;
        if (turns.length === 0) {
          this.stores.delete(folderKey(store.folder));
          await fs.rm(store.place, { recursive: true, force: true, maxRetries: 3 });
          return;
        }
        await writeTurns(store.place, store.folder, turns);
        await store.clean(new Set(treesOf(turns)));
        if (!await isTooBig()) return;
        turns = turns.slice(Math.ceil(turns.length / 2));
      }
    });
  }
}
