/** DRAM IPC - The user's own files for shortcuts and layout, and a start without them. */
import type { Yours, YoursName } from '../../shared/types/yours.js';
import { validateArray, validateString } from '../ipc-validation.js';
import type { UserFile } from '../yours/user-file.js';

const MAX_NAMES = 300;

export interface YoursHandlerDeps {
  files: Record<YoursName, UserFile<any>>;
  /** Opens a file in the user's own editor. Gives the problem as text, or an empty text. */
  open(file: string): Promise<string>;
  /** The files can be there now, so they can be watched. */
  onFile(): void;
  restart(isSafe: boolean): void;
}

export function registerYoursHandlers(ipc, { files, open, onFile, restart }: YoursHandlerDeps) {
  const fileFor = (name: unknown): UserFile<any> => {
    if (typeof name !== 'string' || !Object.hasOwn(files, name)) throw new Error('Invalid input: expected the name of a file');
    return files[name];
  };

  ipc.handle('yours:get', async (): Promise<Yours> => {
    await Promise.all(Object.values(files).map((file) => file.reload()));
    return { shortcuts: files.shortcuts.state(), layout: files.layout.state() };
  });
  ipc.handle('yours:save', async (_event, name, part, drop) => {
    if (typeof part !== 'object' || part === null || Array.isArray(part)) throw new Error('Invalid input: expected names and values');
    await fileFor(name).save(part, validateArray(drop ?? [], MAX_NAMES).map((each) => validateString(each, MAX_NAMES)));
    onFile();
  });
  ipc.handle('yours:reset', async (_event, name) => fileFor(name).reset());
  ipc.handle('yours:openFile', async (_event, name) => {
    const problem = await open(await fileFor(name).makeFile());
    onFile();
    if (problem) throw new Error(problem);
  });
  ipc.handle('yours:restart', async (_event, isSafe) => restart(isSafe === true));
}
