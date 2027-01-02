/**
 * Where a chat works when the user has not chosen a folder: `DRAM` in Documents, or in the home folder when
 * there is no Documents folder that DRAM can use. Windows can be without one, and then it gives an error.
 */
import fs from 'fs/promises';
import path from 'path';

const isFolder = async (folder: string) => Boolean((await fs.stat(folder).catch(() => null))?.isDirectory());

/** `chosen` is the workspace from Settings. It counts only while it exists. */
export async function findWorkingFolder(chosen: unknown, { documents, home }: { documents(): string; home: string }): Promise<string> {
  if (typeof chosen === 'string' && path.isAbsolute(chosen) && await isFolder(chosen)) return chosen;
  try {
    return await make(documents());
  } catch {
    return make(home);
  }
}

async function make(parent: string): Promise<string> {
  const folder = path.join(parent, 'DRAM');
  await fs.mkdir(folder, { recursive: true });
  return folder;
}
