/**
 * Separate copies of a project, so that two chats do not write in one folder. Each one is a git worktree that DRAM
 * makes outside the project, from the project as it is now.
 *
 * Invariants:
 * - A copy that holds work is deleted only when the user saw exactly that work and said yes.
 * - Nothing is deleted or brought back while an agent works there.
 * - Changes are brought back only when every one of them fits. A file that changed on both sides stops all of them.
 * - It is no sandbox. An agent can still reach the rest of the computer, and the history that git shares.
 */
import { createHash, randomBytes } from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import { setTimeout as sleep } from 'timers/promises';
import type { ChangedFile, FileLines, UndoResult } from '../../shared/types/changes.js';
import type { WorktreeSummary, WorktreeWork } from '../../shared/types/worktrees.js';
import type { ChatIndex } from '../chats/chat-index.js';
import { CopyStore, inBatches } from '../checkpoints/copy-store.js';
import type { Copy } from '../checkpoints/copy-store.js';
import { createGit, findGit } from '../checkpoints/git-run.js';
import { folderKey, NoCopies, overlaps, refusal } from '../checkpoints/limits.js';
import { describeFiles, putBack } from '../checkpoints/undo.js';
import type { TurnHooks } from '../checks/turn-hooks.js';
import { KeyedQueue } from '../keyed-queue.js';
import { layOut } from './lay-out.js';
import { findProject, openHistory, openProject } from './project-git.js';
import type { Project } from './project-git.js';
import { deleteRecord, readRecords, writeRecord } from './records.js';
import type { WorktreeRecord } from './records.js';

const NO_GIT = 'DRAM needs git to make a separate copy, and did not find it on this computer.';
const GONE = 'DRAM does not have this separate copy any more.';
const BUSY = 'An agent works there now. Wait until it is done, or stop it first.';
const MOVED_ON = 'Something changed there just now. Look at it again, and then decide.';
const IN_USE = 'Another program still uses this separate copy, so DRAM did not delete it. Close that program, and try again.';
const LOCK = 'DRAM keeps a chat here. Delete the copy in DRAM.';
const MAKE_TIMEOUT_MS = 10 * 60_000;
/** The end of a turn that was just stopped. */
const QUIET_TIMEOUT_MS = 15_000;
const REMOVED = '.removed';

/** A new copy, and the folder in it that the chat had in the project. */
export interface MadeWorktree {
  id: string;
  folder: string;
}

export interface WorktreeDeps {
  /** What DRAM knows of each copy, and its content at the start. */
  place: string;
  /** Where the copies go. Short, because Windows has a limit for paths. */
  root: string;
  /** DRAM's own data, and the user's home folder. Neither is ever copied as a whole. */
  data: string;
  home: string;
  env: NodeJS.ProcessEnv;
  index: Pick<ChatIndex, 'list' | 'get'>;
  debugLog(...args: any[]): void;
}

const isInside = (file: string, folder: string) => file === folder || file.startsWith(folder + path.sep);
const nameOf = (project: string) => path.basename(project).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'project';

export class Worktrees {
  private deps: WorktreeDeps;
  private records: Map<string, WorktreeRecord>;
  private queue = new KeyedQueue();
  /** What runs now, by turn. */
  private working = new Map<string, { chatId: string; isOver: Promise<void>; end(): void }>();

  constructor(deps: WorktreeDeps) {
    this.deps = deps;
    this.records = new Map(readRecords(deps.place).map((record) => [record.id, record]));
  }

  // ---- Making ----------------------------------------------------------------

  /** Why this folder cannot have a separate copy, or null. */
  async refusalOf(folder: string): Promise<string | null> {
    try {
      await this.lookAt(folder);
      return null;
    } catch (err) {
      if (err instanceof NoCopies) return err.message;
      this.deps.debugLog('[Worktrees] Could not look at a folder:', err.message);
      return 'Git could not read the project in this folder, so DRAM cannot make a separate copy of it.';
    }
  }

  private async lookAt(folder: string): Promise<{ program: string; project: Project }> {
    const program = await findGit(this.deps.env);
    if (!program) throw new NoCopies(NO_GIT);
    await fs.mkdir(this.deps.place, { recursive: true });
    const project = await findProject(program, this.deps.place, folder, this.deps.env);
    const reason = refusal(project.top, this.deps);
    if (reason) throw new NoCopies(reason);
    return { program, project };
  }

  /** Gives the same folder inside a new copy. A failure leaves nothing behind. */
  async make(folder: string): Promise<MadeWorktree> {
    const { program, project } = await this.lookAt(folder);
    const { record, inner } = await this.build(program, project);
    this.records.set(record.id, record);
    return { id: record.id, folder: inner };
  }

  /**
   * Two copies with the same content. The project can change while they are made, so the second one is made from the
   * first, where nobody has been yet. Both belong to the project.
   */
  async makeTwo(folder: string): Promise<[MadeWorktree, MadeWorktree]> {
    const { program, project } = await this.lookAt(folder);
    const first = await this.build(program, project);
    try {
      const second = await this.build(program, { ...project, commit: first.record.commit }, first.record.root);
      if (second.record.tree !== first.record.tree) {
        await this.discard(second.record);
        throw new NoCopies('Something changed the first copy while DRAM made the second one, so they are not the same. Try again.');
      }
      // Only now, because a copy that DRAM knows and no chat uses can be cleaned up.
      for (const { record } of [first, second]) this.records.set(record.id, record);
      return [{ id: first.record.id, folder: first.inner }, { id: second.record.id, folder: second.inner }];
    } catch (err) {
      await this.discard(first.record).catch((why) => this.deps.debugLog('[Worktrees] Could not clean up the first of two copies:', why.message));
      throw err;
    }
  }

  /** `from` is where the files come from: the project, or a copy of it. */
  private async build(program: string, project: Project, from = project.top): Promise<{ record: WorktreeRecord; inner: string }> {
    const signal = AbortSignal.timeout(MAKE_TIMEOUT_MS);
    const id = `${nameOf(project.top)}-${randomBytes(3).toString('hex')}`;
    await fs.mkdir(this.deps.root, { recursive: true });
    const root = path.join(await fs.realpath(this.deps.root), id);
    const record: WorktreeRecord = { id, isReady: false, project: project.top, history: project.history, root, commit: project.commit, tree: '', outside: {}, createdAt: Date.now() };
    // First, so that what a crash leaves half done is found again.
    await writeRecord(this.deps.place, record);
    try {
      const { tree } = await this.storeOf(program, record, from).take(signal);
      const { git } = await openProject(program, this.deps.place, from, this.deps.env);
      await git(['worktree', 'add', '-q', '--no-checkout', '--detach', root, project.commit], { signal });
      await git(['worktree', 'lock', '--reason', LOCK, root], { signal });
      const worktree = await openProject(program, this.deps.place, root, this.deps.env);
      const store = createGit(program, path.join(this.deps.place, id, 'git'), root, this.deps.env);
      await layOut({ from, project: git, to: root, worktree: worktree.git, store, tree }, signal);

      const inner = path.join(root, project.inner);
      if (!(await fs.stat(inner).catch(() => null))?.isDirectory()) throw new NoCopies('Git ignores this folder in its project, or it is empty. So it would not be in a separate copy.');
      // Looked at again, because what was left out of the store lies there too by now.
      const start = await this.storeOf(program, record).take(signal);
      Object.assign(record, { isReady: true, tree: start.tree, outside: await this.marksOf(root, start) });
      await writeRecord(this.deps.place, record);
      return { record, inner };
    } catch (err) {
      await this.discard(record).catch((why) => this.deps.debugLog('[Worktrees] Could not clean up a copy that failed:', why.message));
      if (signal.aborted) throw new NoCopies('Making a separate copy took too long. Name what you do not need in a .gitignore file in the project.');
      throw err;
    }
  }

  private storeOf(program: string, { id, root }: WorktreeRecord, folder = root): CopyStore {
    return new CopyStore(folder, path.join(this.deps.place, id), (store, work) => createGit(program, store, work, this.deps.env));
  }

  /** What the store does not hold: enough to see that it changed. */
  private async marksOf(root: string, { notCopied }: Copy): Promise<Record<string, string>> {
    return Object.fromEntries(await inBatches(notCopied, async (file) => {
      const stat = file.endsWith('/') ? null : await fs.lstat(path.join(root, file)).catch(() => null);
      return [file, stat ? `${stat.size} ${stat.mtimeMs}` : ''];
    }));
  }

  // ---- Knowing who works there ------------------------------------------------

  /** Notes when an agent works, around what the turns already do. */
  watch(hooks: TurnHooks): TurnHooks {
    const begin = (chatId: string, turnId: string) => {
      let end = () => { };
      const isOver = new Promise<void>((resolve) => { end = resolve; });
      this.working.set(turnId, { chatId, isOver, end });
    };
    return {
      before: (chatId, turnId, isStopped) => {
        begin(chatId, turnId);
        return hooks.before(chatId, turnId, isStopped);
      },
      goOn: (chatId, turnId) => {
        begin(chatId, turnId);
        hooks.goOn(chatId, turnId);
      },
      after: async (turnId, end) => {
        try {
          return await hooks.after(turnId, end);
        } finally {
          this.working.get(turnId)?.end();
          this.working.delete(turnId);
        }
      }
    };
  }

  private turnsIn(folder: string): Promise<void>[] {
    const key = folderKey(folder);
    return [...this.working.values()].filter(({ chatId }) => {
      const where = this.deps.index.get(chatId)?.folder;
      return where && overlaps(folderKey(where), key);
    }).map(({ isOver }) => isOver);
  }

  private chatsIn({ root }: WorktreeRecord) {
    return this.deps.index.list().filter(({ folder }) => folder && isInside(folderKey(folder), folderKey(root)));
  }

  /** An agent works in this copy now, or where its work would go back to. */
  isBusy(id: string): boolean {
    const { root, project } = this.find(id);
    return this.turnsIn(root).length + this.turnsIn(project).length > 0;
  }

  /** The path in the project, for a path in a copy of it. */
  originOf(file: string): string {
    for (const { root, project } of this.records.values()) {
      if (isInside(folderKey(file), folderKey(root))) return this.originOf(path.join(project, path.resolve(file).slice(root.length)));
    }
    return file;
  }

  list(): WorktreeSummary[] {
    return [...this.records.values()].map((record) => ({
      id: record.id, project: record.project, root: record.root, createdAt: record.createdAt, chats: this.chatsIn(record).map(({ title }) => title)
    })).sort((a, b) => b.createdAt - a.createdAt);
  }

  // ---- What is only there ------------------------------------------------------

  async look(id: string): Promise<WorktreeWork> {
    return this.inTurn(id, async (record, store) => (await this.compare(record, store)).work);
  }

  async lines(id: string, file: string): Promise<FileLines> {
    return this.inTurn(id, async ({ tree }, store) => store.lines(tree, (await store.take()).tree, file));
  }

  private async compare(record: WorktreeRecord, store: CopyStore) {
    const { id, root, project, tree, commit, outside } = record;
    const now = await store.take();
    const changes = await store.changes({ tree, notCopied: [] }, now);
    const files = await describeFiles(store, changes, project);
    const marks = await this.marksOf(root, now);
    const outOfReach = [...new Set([...Object.keys(outside), ...Object.keys(marks)])].filter((file) => outside[file] !== marks[file]).sort();
    const { git } = await openProject(await this.program(), this.deps.place, root, this.deps.env);
    const head = (await git(['rev-parse', '--verify', '-q', 'HEAD']).catch(() => Buffer.from(''))).toString().trim();
    // Another worktree can hold them too, but nobody would look for them there.
    const commits = head ? Number((await git(['rev-list', '--count', head, '--not', commit, '--branches', '--tags', '--remotes'])).toString()) : 0;
    const work: WorktreeWork = {
      id, project, files, commits, outOfReach,
      hasWork: commits > 0 || outOfReach.length > 0 || files.some(({ state }) => state !== 'as-left'),
      isShared: this.chatsIn(record).length > 1,
      seen: createHash('sha256').update(JSON.stringify([now.tree, head, marks])).digest('hex')
    };
    return { work, changes, now };
  }

  // ---- Bringing it back ----------------------------------------------------------

  /** Puts every change in the project, as edits that are not committed. `seen` is from the last look. */
  async bringBack(id: string, seen: string): Promise<UndoResult> {
    return this.inTurn(id, async (record, store) => {
      if (!(await fs.stat(record.project).catch(() => null))?.isDirectory()) throw new NoCopies('The folder of the project is gone.');
      if (this.isBusy(id)) throw new NoCopies(BUSY);
      const { work, changes, now } = await this.compare(record, store);
      if (work.seen !== seen || work.files.some(({ state }: ChangedFile) => state === 'later' || state === 'blocked')) throw new NoCopies(MOVED_ON);
      const steps = changes.map(({ path: file, before, after }) => ({ path: file, from: before, to: after }));
      const result = await putBack(store, steps, {}, async () => { }, Date.now, record.project);
      // From here on, only what comes after this counts as new.
      if (result.left.length === 0) await this.save({ ...record, tree: now.tree });
      return result;
    });
  }

  // ---- Deleting --------------------------------------------------------------------

  /** `seen` is from the last look, and null when the user saw nothing. */
  async remove(id: string, seen: string | null): Promise<void> {
    const record = this.find(id);
    if (this.chatsIn(record).length > 0) throw new NoCopies('A chat still works in this separate copy. Delete the chat first.');
    await this.whenQuiet(record);
    await this.inTurn(id, async (_record, store) => {
      const { work } = await this.compare(record, store);
      if (work.hasWork && work.seen !== seen) throw new NoCopies(MOVED_ON);
      await this.discard(record);
    });
  }

  /** A chat left this copy. It is deleted when nobody needs it, and kept when it holds work. Never rejects. */
  async letGo(id: string): Promise<void> {
    const record = this.records.get(id);
    if (!record || this.chatsIn(record).length > 0) return;
    try {
      if (await fs.stat(record.root).then(() => false, (err) => err.code === 'ENOENT')) await this.discard(record);
      else await this.remove(id, null);
    } catch (err) {
      this.deps.debugLog(`[Worktrees] Kept the copy ${id}:`, err.message);
    }
  }

  /** What a crash left behind, and copies that no chat uses and that hold nothing. Once after each start is enough. */
  async cleanUp(): Promise<void> {
    for (const name of await fs.readdir(this.deps.root).catch(() => [])) {
      if (name.endsWith(REMOVED)) await this.erase(path.join(this.deps.root, name)).catch((err) => this.deps.debugLog('[Worktrees] Could not clean up:', err.message));
    }
    for (const record of [...this.records.values()]) await this.letGo(record.id);
  }

  /** Copies that were never ready. No agent has been there. Before any chat can make a new one. */
  async dropUnfinished(): Promise<void> {
    for (const record of readRecords(this.deps.place, false)) await this.discard(record).catch((err) => this.deps.debugLog('[Worktrees] Could not clean up:', err.message));
  }

  private async whenQuiet(record: WorktreeRecord): Promise<void> {
    // The chat may be gone from the list already, so its turns are known only by the folder of others. Look at all.
    const turns = [...this.working.values()].filter(({ chatId }) => !this.deps.index.get(chatId)).map(({ isOver }) => isOver).concat(this.turnsIn(record.root));
    if (turns.length === 0) return;
    const isQuiet = await Promise.race([Promise.all(turns).then(() => true), sleep(QUIET_TIMEOUT_MS, false, { ref: false })]);
    if (!isQuiet) throw new NoCopies(BUSY);
  }

  /** Takes the copy away first and deletes it then, so that a file in use stops it before anything is lost. */
  private async discard(record: WorktreeRecord): Promise<void> {
    const { id, root, history } = record;
    const gone = `${root}${REMOVED}`;
    for (let tries = 1; ; tries++) {
      try {
        await fs.rename(root, gone);
        break;
      } catch (err) {
        if (err.code === 'ENOENT') break;
        if (tries === 5) throw new NoCopies(IN_USE);
        await sleep(200);
      }
    }
    this.records.delete(id);
    const program = await findGit(this.deps.env);
    if (program) {
      const git = openHistory(program, this.deps.place, history, this.deps.env);
      // Git keeps a note of each worktree. Without the folder, that note is all there is left.
      await git(['worktree', 'unlock', root]).catch(() => { });
      await git(['worktree', 'remove', '--force', root]).catch((err) => this.deps.debugLog(`[Worktrees] Git still has a note of ${id}:`, err.message));
    }
    await this.erase(gone);
    await deleteRecord(this.deps.place, id);
  }

  private erase(folder: string): Promise<void> {
    return fs.rm(folder, { recursive: true, force: true, maxRetries: 5 });
  }

  // ---- Helpers ------------------------------------------------------------------------

  rootOf(id: string): string {
    return this.find(id).root;
  }

  private find(id: string): WorktreeRecord {
    const record = this.records.get(id);
    if (!record) throw new NoCopies(GONE);
    return record;
  }

  private async program(): Promise<string> {
    const program = await findGit(this.deps.env);
    if (!program) throw new NoCopies(NO_GIT);
    return program;
  }

  private async save(record: WorktreeRecord): Promise<void> {
    await writeRecord(this.deps.place, record);
    this.records.set(record.id, record);
  }

  /** One task at a time for each copy, because they share one index. */
  private inTurn<T>(id: string, task: (record: WorktreeRecord, store: CopyStore) => Promise<T>): Promise<T> {
    return this.queue.run(id, async () => {
      const record = this.find(id);
      return task(record, this.storeOf(await this.program(), record));
    });
  }
}
