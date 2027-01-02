/** Which folders DRAM makes copies of, and how much of them. */
import path from 'path';

export const MAX_FILES = 20_000;
export const MAX_TOTAL_BYTES = 300_000_000;
export const MAX_FILE_BYTES = 20_000_000;
/** The user waits this long at most before the agent gets the message. */
export const TAKE_TIMEOUT_MS = 30_000;
export const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
export const MAX_STORE_BYTES = 1_000_000_000;

/** Something the user should read, in place of the changes. */
export class NoCopies extends Error { }

const IGNORES_CASE = process.platform === 'win32' || process.platform === 'darwin';

/** The same folder always gives the same text. `folder` must be a real path. */
export const folderKey = (folder: string) => (IGNORES_CASE ? path.resolve(folder).toLowerCase() : path.resolve(folder));

const isInside = (inner: string, outer: string) => inner === outer || inner.startsWith(outer.endsWith(path.sep) ? outer : outer + path.sep);

/** True when a file can be in both. Takes keys. */
export const overlaps = (one: string, other: string) => isInside(one, other) || isInside(other, one);

/** Paths that are one and the same file on a computer that does not tell upper case from lower case. */
export function sameButForCase(paths: string[], ignoresCase = IGNORES_CASE): Set<string> {
  const seen = new Map<string, string[]>();
  if (ignoresCase) for (const each of paths) seen.set(each.toLowerCase(), [...(seen.get(each.toLowerCase()) ?? []), each]);
  return new Set([...seen.values()].filter((same) => same.length > 1).flat());
}

/** Why DRAM makes no copies of this folder, or null. */
export function refusal(folder: string, { home, data }: { home: string; data: string }): string | null {
  const key = folderKey(folder);
  if (path.dirname(key) === key) return 'This chat works in a whole drive. DRAM keeps copies only of a folder inside it.';
  if (isInside(folderKey(home), key)) return 'This chat works in your whole home folder. DRAM keeps copies only of a folder inside it.';
  if (overlaps(key, folderKey(data))) return 'This chat works in the folder where DRAM keeps its own data, so DRAM makes no copies of it.';
  return null;
}
