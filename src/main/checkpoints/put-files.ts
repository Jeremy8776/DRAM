/**
 * Looks at single files in the user's folder, and puts earlier content back.
 *
 * Invariants:
 * - A file is changed only when it still holds exactly what the caller saw. It is looked at again just before.
 * - Nothing is written or deleted behind a link, because that can be outside the folder.
 * - A file is replaced as a whole, so that a full disk or a crash never leaves half of one.
 */
import { createHash, randomUUID } from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import type { Entry } from './diff-text.js';
import { MAX_FILE_BYTES } from './limits.js';

const IS_WINDOWS = process.platform === 'win32';
const LINK = '120000';
const PROGRAM = '100755';

export interface Found {
  entry: Entry | null;
  content?: Buffer;
  /** Why DRAM keeps its hands off. Then nothing else here counts. */
  why?: string;
}

/** One text for each state that a file can be in. Windows has no mark for a program, so there it says nothing. */
export const keyOf = (entry: Entry | null) => (entry ? `${IS_WINDOWS && entry.mode === PROGRAM ? '100644' : entry.mode} ${entry.oid}` : 'none');

const gitName = (content: Buffer) => createHash('sha1').update(`blob ${content.length}\0`).update(content).digest('hex');

async function linkAbove(folder: string, file: string): Promise<boolean> {
  for (let each = path.posix.dirname(file); each !== '.'; each = path.posix.dirname(each)) {
    if (await fs.lstat(path.join(folder, each)).then((stat) => stat.isSymbolicLink(), () => false)) return true;
  }
  return false;
}

/** What is at this path now. */
export async function lookAt(folder: string, file: string): Promise<Found> {
  const full = path.join(folder, file);
  if (await linkAbove(folder, file)) return { entry: null, why: 'It lies behind a link to another folder now.' };
  try {
    const stat = await fs.lstat(full);
    if (stat.isDirectory()) return { entry: null };
    if (!stat.isSymbolicLink() && !stat.isFile()) return { entry: null, why: 'It is not a normal file now.' };
    if (stat.size > MAX_FILE_BYTES) return { entry: null, why: 'It is too large now for DRAM to keep a copy.' };
    const content = stat.isSymbolicLink() ? Buffer.from(await fs.readlink(full)) : await fs.readFile(full);
    const mode = stat.isSymbolicLink() ? LINK : !IS_WINDOWS && stat.mode & 0o100 ? PROGRAM : '100644';
    return { entry: { mode, oid: gitName(content) }, content };
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return { entry: null };
    return { entry: null, why: `DRAM cannot read it: ${err.message}` };
  }
}

/** Folders that are empty now held only what was taken away. */
async function removeEmptyFolders(folder: string, file: string): Promise<void> {
  for (let each = path.posix.dirname(file); each !== '.'; each = path.posix.dirname(each)) {
    try {
      await fs.rmdir(path.join(folder, each));
    } catch {
      return;
    }
  }
}

/** Puts `target` at this path, in place of what has the key `expected`. Throws when that is not there any more. */
export async function putFile(folder: string, file: string, expected: string, target: { entry: Entry; content: Buffer } | null): Promise<void> {
  const full = path.join(folder, file);
  const check = async () => {
    const found = await lookAt(folder, file);
    if (found.why !== undefined) throw new Error(found.why);
    if (keyOf(found.entry) !== expected) throw new Error('It changed just now.');
  };
  if (!target) {
    await check();
    await fs.unlink(full);
    await removeEmptyFolders(folder, file);
    return;
  }
  await check();
  await fs.mkdir(path.dirname(full), { recursive: true });
  const draft = path.join(path.dirname(full), `.dram-${randomUUID()}.tmp`);
  try {
    if (target.entry.mode === LINK) {
      await fs.symlink(target.content.toString(), draft);
    } else {
      const old = await fs.stat(full).catch(() => null);
      await fs.writeFile(draft, target.content, { flag: 'wx' });
      if (!IS_WINDOWS) {
        const mode = old?.isFile() ? old.mode & 0o777 : 0o644;
        await fs.chmod(draft, target.entry.mode === PROGRAM ? mode | 0o111 : mode & ~0o111);
      }
    }
    await check();
    await fs.rename(draft, full);
  } catch (err) {
    await fs.rm(draft, { force: true });
    throw err;
  }
}
