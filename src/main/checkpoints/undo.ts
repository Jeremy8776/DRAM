/**
 * Takes back what a turn changed, or puts it there again.
 *
 * Invariants:
 * - A file that changed after the turn is left alone, unless the user saw that very content and said yes to losing it.
 * - Before anything is written, what is there now is kept and noted, so that the undo can be taken back too.
 */
import type { ChangedFile, UndoResult } from '../../shared/types/changes.js';
import { inBatches } from './copy-store.js';
import type { CopyStore } from './copy-store.js';
import type { CountedChange, Entry, PathChange } from './diff-text.js';
import { sameButForCase } from './limits.js';
import { keyOf, lookAt, putFile } from './put-files.js';
import type { UndoRecord } from './turn-records.js';

const ONLY_CASE = 'Only the upper and lower case of its name changed. This computer sees both names as one file.';

/** Each changed file with its state now. `folder` can be another one than the store's own, with the same files in it. */
export async function describeFiles(store: CopyStore, changes: CountedChange[], folder = store.folder): Promise<ChangedFile[]> {
  const twins = sameButForCase(changes.map((change) => change.path));
  return inBatches(changes, async ({ path, before, after, added, removed }): Promise<ChangedFile> => {
    const file = { path, kind: !before ? 'added' as const : !after ? 'deleted' as const : 'changed' as const, added, removed };
    if (twins.has(path)) return { ...file, state: 'blocked', why: ONLY_CASE };
    const found = await lookAt(folder, path);
    if (found.why !== undefined) return { ...file, state: 'blocked', why: found.why };
    const now = keyOf(found.entry);
    if (now === keyOf(after)) return { ...file, state: 'as-left' };
    return now === keyOf(before) ? { ...file, state: 'undone' } : { ...file, state: 'later', seen: now };
  });
}

interface Step {
  path: string;
  /** What should be there now. */
  from: Entry | null;
  to: Entry | null;
}

/**
 * Brings each file from `from` to `to`. `overwrite` names, for a file with other content, the content that the user
 * agreed to lose. `note` must save its record before this goes on.
 */
export async function putBack(store: CopyStore, steps: Step[], overwrite: Record<string, string>, note: (record: UndoRecord) => Promise<void>, now: () => number, folder = store.folder): Promise<UndoResult> {
  const result: UndoResult = { done: [], left: [] };
  const twins = sameButForCase(steps.map((step) => step.path));
  const ready: (PathChange & { key: string })[] = [];
  await inBatches(steps, async ({ path, from, to }) => {
    const leave = (why: string) => { result.left.push({ path, why }); };
    if (twins.has(path)) return leave(ONLY_CASE);
    const found = await lookAt(folder, path);
    if (found.why !== undefined) return leave(found.why);
    const key = keyOf(found.entry);
    if (key === keyOf(to)) return;
    const isAgreed = Object.hasOwn(overwrite, path) && overwrite[path] === key;
    if (key !== keyOf(from) && !isAgreed) return leave('It changed after the turn.');
    if (key !== keyOf(from) && found.content) await store.keepContent(found.content);
    ready.push({ path, before: found.entry, after: to, key });
  });
  if (ready.length === 0) return result;

  // What goes away comes first, because a folder can stand where a file has to come back. The deepest one leads.
  ready.sort((a, b) => Number(a.after !== null) - Number(b.after !== null) || b.path.length - a.path.length);
  const files = ready.map(({ path, before, after }) => ({ path, before, after }));
  await note({ at: now(), tree: await store.keepEntries(files), files });
  for (const { path, after, key } of ready) {
    try {
      await putFile(folder, path, key, after && { entry: after, content: await store.read(after) });
      result.done.push(path);
    } catch (err) {
      result.left.push({ path, why: err.message });
    }
  }
  return result;
}
