/** The user's own files that change DRAM. */
import type { Layout } from '../layout.js';
import type { Shortcuts } from '../shortcuts.js';

export interface UserFileState<T> {
  file: string;
  /** The last good values. */
  value: T;
  /** What is wrong with the file now. */
  mistake: string | null;
  /** False in safe mode. */
  readsFile: boolean;
}

export interface Yours {
  shortcuts: UserFileState<Shortcuts>;
  layout: UserFileState<Layout>;
}
export type YoursName = keyof Yours;
