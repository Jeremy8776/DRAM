/**
 * What the user can look at and take back in the Changes panel: one turn, or all turns of a chat as one change.
 *
 * Invariants:
 * - All turns of a chat as one is what differs between before the first and after the last, in files that a turn
 *   changed. Nothing is merged, so it is as exact as one turn.
 * - "Kept" is a mark that the user looked at what a turn did to a file. All turns as one is kept when each of them is,
 *   so a next turn that changes the file needs a new look. It changes no file.
 */
import { ALL_TURNS } from '../../shared/types/changes.js';
import type { ChangedFile, FileLines, TurnChanges, UndoResult } from '../../shared/types/changes.js';
import { inBatches } from './copy-store.js';
import type { Copy, CopyStore } from './copy-store.js';
import type { CountedChange } from './diff-text.js';
import { NoCopies } from './limits.js';
import { readParts, statesOf, withPart } from './parts.js';
import type { Part } from './parts.js';
import { keyOf, lookAt } from './put-files.js';
import type { TurnRecord, UndoRecord } from './turn-records.js';
import { describeFiles, putBack } from './undo.js';

const GONE = 'DRAM does not have the copies of this turn any more.';
const MOVED = 'This part, or a line beside it, changed after the turn. Undo the whole file, or change it yourself.';

export interface Span {
  id: string;
  at: number;
  before: Copy;
  after: Copy;
  turns: TurnRecord[];
  undos: UndoRecord[];
}

/** `turnId` can be `ALL_TURNS`. An undo of all turns is noted on the last one, apart from its own. */
export function spanOf(all: TurnRecord[], chatId: string, turnId: string): Span {
  const own = all.filter((turn) => turn.chatId === chatId);
  const turns = turnId === ALL_TURNS ? own : own.filter(({ id }) => id === turnId);
  const last = turns.at(-1);
  if (!last) throw new NoCopies(GONE);
  return { id: turnId, at: last.at, before: turns[0].before, after: last.after, turns, undos: turnId === ALL_TURNS ? last.allUndos ??= [] : last.undos };
}

/** What each turn did to each file. */
async function byTurn(store: CopyStore, { turns }: Span): Promise<{ turn: TurnRecord; path: string; key: string }[]> {
  return (await inBatches(turns, async (turn) => (await store.changes(turn.before, turn.after)).map(({ path, after }) => ({ turn, path, key: keyOf(after) })), 8)).flat();
}

export async function changesOf(store: CopyStore, span: Span): Promise<CountedChange[]> {
  const changes = await store.changes(span.before, span.after);
  if (span.turns.length === 1) return changes;
  const touched = new Set((await byTurn(store, span)).map(({ path }) => path));
  return changes.filter(({ path }) => touched.has(path));
}

interface Parted {
  parts: Part[];
  states: PartStates;
  sinceBefore: Part[];
  sinceAfter: Part[];
  before: Buffer;
  after: Buffer;
  now: Buffer;
}
type PartStates = ReturnType<typeof statesOf>;

/** Null for a file that has no parts to choose from: a new or deleted one, one that is not text, or a very long change. */
async function readParted(store: CopyStore, { before, after, added }: CountedChange, now: Buffer): Promise<Parted | null> {
  if (!before || !after || added === null) return null;
  const nowId = await store.keepContent(now);
  const patches = await Promise.all([[before.oid, after.oid], [before.oid, nowId], [after.oid, nowId]].map(([from, to]) => store.between(from, to)));
  if (patches.some((patch) => patch === null)) return null;
  const [parts, sinceBefore, sinceAfter] = patches.map((patch) => readParts(patch!));
  const [contentBefore, contentAfter] = await Promise.all([store.read(before), store.read(after)]);
  return { parts, states: statesOf(parts, sinceBefore, sinceAfter), sinceBefore, sinceAfter, before: contentBefore, after: contentAfter, now };
}

/** Only parts were undone, so nothing of the user's own is in the file. */
function isOnlyParts({ parts, states, before, after, now }: Parted): boolean {
  if (!states.includes('undone')) return false;
  // From the last one up, so that the places of the others stay right.
  const made = parts.reduceRight((content, part, i) => (states[i] === 'undone' ? withPart(content, before, part.after, part.before, []) : content), after);
  return made.equals(now);
}

export async function showSpan(store: CopyStore, span: Span): Promise<TurnChanges> {
  const { id, at, before, after, turns, undos } = span;
  const changes = await changesOf(store, span);
  const files = await describeFiles(store, changes);
  const isNew = new Set((await byTurn(store, span)).filter(({ turn, path, key }) => turn.kept?.[path] !== key).map(({ path }) => path));
  return {
    id, at,
    isMixed: turns.some((turn) => turn.isMixed), isLate: turns.some((turn) => turn.isLate), isCut: turns.some((turn) => turn.isCut),
    files: await inBatches(files.map((file, i) => ({ file, change: changes[i] })), async ({ file, change }): Promise<ChangedFile> => {
      const marked = isNew.has(file.path) ? file : { ...file, isKept: true };
      if (file.state !== 'later' || file.kind !== 'changed') return marked;
      const { content } = await lookAt(store.folder, file.path);
      const parted = content && await readParted(store, change, content);
      return parted && isOnlyParts(parted) ? { ...marked, state: 'partly' } : marked;
    }, 8),
    notCopied: [...new Set([...before.notCopied, ...after.notCopied])],
    canPutBack: undos.at(-1)?.files.length ?? 0
  };
}

async function changeOf(store: CopyStore, span: Span, file: string): Promise<CountedChange | undefined> {
  return (await changesOf(store, span)).find(({ path }) => path === file);
}

/** The lines of one file, and its parts when there is more than one to choose from. */
export async function linesOf(store: CopyStore, span: Span, file: string): Promise<FileLines> {
  const lines = await store.lines(span.before.tree, span.after.tree, file);
  const change = lines.isCut ? undefined : await changeOf(store, span, file);
  const found = change && await lookAt(store.folder, file);
  const parted = change && found?.content && await readParted(store, change, found.content);
  return parted && parted.parts.length > 1 ? { ...lines, parts: parted.states, seen: keyOf(found!.entry) } : lines;
}

/**
 * Takes one part of a file back, or puts it there again. `seen` names the content of the file that the user saw.
 * `save` writes the list of turns.
 */
export async function movePart(store: CopyStore, span: Span, file: string, index: number, isBack: boolean, seen: string, save: () => Promise<void>, now: () => number): Promise<UndoResult> {
  const leave = (why: string): UndoResult => ({ done: [], left: [{ path: file, why }] });
  const change = await changeOf(store, span, file);
  const found = await lookAt(store.folder, file);
  if (found.why !== undefined) return leave(found.why);
  const parted = change && found.content && await readParted(store, change, found.content);
  const part = parted && parted.parts[index];
  if (!parted || !part || !found.entry) return leave('It has no such part any more.');
  if (keyOf(found.entry) !== seen) return leave('It changed just now.');
  if (parted.states[index] !== (isBack ? 'undone' : 'as-left')) return leave(MOVED);
  const content = isBack
    ? withPart(parted.now, parted.after, part.before, part.after, parted.sinceBefore)
    : withPart(parted.now, parted.before, part.after, part.before, parted.sinceAfter);
  const to = { mode: found.entry.mode, oid: await store.keepContent(content) };
  return putBack(store, [{ path: file, from: found.entry, to }], {}, async (record) => {
    const last = span.undos.at(-1);
    const isLast = last?.files.length === 1 && last.files[0].path === file && last.files[0].before?.oid === to.oid && last.files[0].after?.oid === found.entry!.oid;
    // Putting the last one back leaves nothing to put back. An earlier one is not noted, because its button is still there.
    if (!isBack) span.undos.push(record);
    else if (isLast) span.undos.pop();
    await save();
  }, now);
}

/** Notes which files the user looked at, or takes the mark away. `paths` is null for all. */
export async function keepFiles(store: CopyStore, span: Span, paths: string[] | null, isKept: boolean): Promise<void> {
  for (const { turn, path, key } of await byTurn(store, span)) {
    if (paths && !paths.includes(path)) continue;
    if (isKept) turn.kept = { ...turn.kept, [path]: key };
    else if (turn.kept) delete turn.kept[path];
  }
}
