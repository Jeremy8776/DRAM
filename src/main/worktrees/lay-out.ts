/**
 * Fills a new worktree with the project as it is now, also with what is not committed yet.
 *
 * Invariants:
 * - Files arrive byte for byte, through DRAM's own store. So no filter of the project runs, and a file that nobody
 *   changed is the same on both sides.
 * - Nothing is read behind a link, because that can be outside the project.
 */
import fs from 'fs/promises';
import path from 'path';
import { inBatches, linkFinder } from '../checkpoints/copy-store.js';
import type { Git } from '../checkpoints/git-run.js';
import { NoCopies } from '../checkpoints/limits.js';

/** Names files that git ignores, and that a worktree needs all the same. Other tools read it too. */
const INCLUDE_FILE = '.worktreeinclude';
const MAX_INCLUDED_FILES = 100_000;
const MAX_INCLUDED_BYTES = 3_000_000_000;

const readPaths = (output: Buffer) => output.toString('utf8').split('\0').filter(Boolean);

/** Copies what lies at each path, when it is there. A folder arrives empty. */
async function carry(from: string, to: string, paths: string[], signal: AbortSignal): Promise<void> {
  const isBehindLink = linkFinder(from);
  await inBatches(paths, async (each) => {
    signal.throwIfAborted();
    const file = path.join(from, each);
    const target = path.join(to, each);
    const stat = await fs.lstat(file).catch(() => null);
    if (!stat || await isBehindLink(each)) return;
    if (stat.isDirectory()) {
      await fs.mkdir(target, { recursive: true });
      return;
    }
    if (!stat.isFile() && !stat.isSymbolicLink()) return;
    await fs.mkdir(path.dirname(target), { recursive: true });
    // shortcut: a link is left out on Windows, where making one needs rights that most users do not have.
    if (stat.isSymbolicLink()) await fs.symlink(await fs.readlink(file), target).catch((err) => { if (err.code !== 'EEXIST' && err.code !== 'EPERM') throw err; });
    else await fs.copyFile(file, target, fs.constants.COPYFILE_FICLONE);
  });
}

async function findIncluded(project: Git, from: string, signal: AbortSignal): Promise<string[]> {
  const list = path.join(from, INCLUDE_FILE);
  if (!(await fs.lstat(list).catch(() => null))?.isFile()) return [];
  // A name with a slash at its end is another git project.
  const paths = readPaths(await project(['ls-files', '-z', '-o', '-i', `--exclude-from=${list}`], { signal })).filter((each) => !each.endsWith('/'));
  const tooMuch = (what: string) => new NoCopies(`${INCLUDE_FILE} in this project names more than ${what}, which is too much for a separate copy. Name less there.`);
  if (paths.length > MAX_INCLUDED_FILES) throw tooMuch(`${MAX_INCLUDED_FILES.toLocaleString('en-GB')} files`);
  const sizes = await inBatches(paths, (each) => fs.lstat(path.join(from, each)).then(({ size }) => size, () => 0));
  if (sizes.reduce((sum, size) => sum + size, 0) > MAX_INCLUDED_BYTES) throw tooMuch(`${MAX_INCLUDED_BYTES / 1_000_000_000} GB`);
  return paths;
}

export interface Sides {
  /** The top folder of the project, and git there. */
  from: string;
  project: Git;
  /** The new worktree, which has no files yet, and git there. */
  to: string;
  worktree: Git;
  /** DRAM's store, with the new worktree as its folder. */
  store: Git;
  /** The project as it is now, in that store. */
  tree: string;
}

export async function layOut({ from, project, to, worktree, store, tree }: Sides, signal: AbortSignal): Promise<void> {
  const included = await findIncluded(project, from, signal);
  await store(['read-tree', tree], { signal });
  await store(['checkout-index', '-a', '-f', '-u', '-q'], { signal });
  // Git must know the files of the commit, or it would call each one new.
  await worktree(['reset', '-q'], { signal });
  // The store leaves out very large files, and files that git keeps although .gitignore names them.
  await carry(from, to, readPaths(await worktree(['ls-files', '-z', '-d'], { signal })), signal);
  await carry(from, to, included, signal);
}
