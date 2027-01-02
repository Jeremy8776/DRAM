/**
 * Which settings hold a password or a key, and what the interface gets in place of one.
 *
 * Invariant: the interface learns that there is a value, and never what it is.
 */

/** Stands for a saved value. It is never saved itself. */
export const SAVED = '(saved)';

/** `serviceAccount` is a file with a private key in it, and a `REFRESH` variable holds a token. */
const KEY_NAME = /token|password|secret|credentials|apiKey|privateKey|serviceAccount|_REFRESH$/i;

export const holdsKey = (path: string): boolean => KEY_NAME.test(path);

const isBranch = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/** True when there is text in it. A number, such as a limit of tokens, is no key. */
export const hasText = (value: unknown): boolean => (isBranch(value) ? Object.values(value).some(hasText) : typeof value === 'string' && value !== '');

/** The same settings with `SAVED` in place of each key. `path` is where the value is. */
export function withoutKeys<T>(value: T, path = ''): T {
  if (typeof value === 'string') return (value && holdsKey(path) ? SAVED : value) as T;
  if (Array.isArray(value)) return value.map((each) => withoutKeys(each, path)) as T;
  if (!isBranch(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([name, each]) => [name, withoutKeys(each, path ? `${path}.${name}` : name)])) as T;
}

/** Something that came from `withoutKeys` and would destroy the real value if it was saved. */
export const hasMark = (value: unknown): boolean => (isBranch(value) ? Object.values(value).some(hasMark) : typeof value === 'string' && value.includes(SAVED));
