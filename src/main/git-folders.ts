/** Finds where git keeps its data for a folder, without running git. */
import fs from 'fs/promises';
import path from 'path';

const isMissing = (err: any) => err.code === 'ENOENT' || err.code === 'ENOTDIR';

/** `shared` is the same as `own`, except in a worktree, where it is that of the whole project. Throws when it cannot be read. */
export async function gitFolders(dotGit: string): Promise<{ own: string; shared: string }> {
  if ((await fs.stat(dotGit)).isDirectory()) return { own: dotGit, shared: dotGit };
  // A worktree or a submodule: a file that says where git keeps its data.
  const own = path.resolve(path.dirname(dotGit), (await fs.readFile(dotGit, 'utf8')).replace(/^gitdir:\s*/, '').trim());
  const common = await fs.readFile(path.join(own, 'commondir'), 'utf8').catch((err) => { if (isMissing(err)) return '.'; throw err; });
  return { own, shared: path.resolve(own, common.trim()) };
}
