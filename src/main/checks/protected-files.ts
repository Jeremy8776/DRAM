/** Notices when files change that must not, such as the tests that a check runs. It looks, and prevents nothing. */
import { createHash } from 'crypto';
import { createReadStream } from 'fs';
import fs from 'fs/promises';
import path from 'path';

const MAX_FILES = 5_000;
const MAX_BYTES = 200_000_000;
const MISSING = 'missing';

/** What is in each file, by its path inside the folder. */
export type Prints = Map<string, string>;

async function hashFile(file: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

/** Throws in words for the user when a name cannot be used. A name that does not exist is kept as missing. */
export async function readPrints(folder: string, names: string[]): Promise<Prints> {
  const prints: Prints = new Map();
  let bytes = 0;
  const look = async (name: string): Promise<void> => {
    const file = path.join(folder, name);
    const stat = await fs.lstat(file).catch((err) => {
      if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return null;
      throw err;
    });
    if (stat?.isDirectory()) {
      for (const child of await fs.readdir(file)) await look(path.join(name, child));
      return;
    }
    bytes += stat?.isFile() ? stat.size : 0;
    if (prints.size >= MAX_FILES || bytes > MAX_BYTES) throw new Error('There are too many files that must not change. Name fewer files, or a smaller folder.');
    const print = !stat ? MISSING
      : stat.isSymbolicLink() ? `link to ${await fs.readlink(file)}`
        : stat.isFile() ? await hashFile(file) : 'other';
    prints.set(name.replaceAll('\\', '/'), print);
  };
  for (const name of names) {
    const inside = path.relative(folder, path.resolve(folder, name));
    if (!inside || inside === '..' || inside.startsWith(`..${path.sep}`) || path.isAbsolute(inside)) {
      throw new Error(`"${name}" is not a file or folder inside this chat's folder.`);
    }
    await look(inside);
  }
  return prints;
}

export const missingFiles = (prints: Prints) => [...prints].filter(([, print]) => print === MISSING).map(([name]) => name);

/** New files count too, because one can change what the others do. */
export function changedFiles(before: Prints, now: Prints): string[] {
  const names = new Set([...before.keys(), ...now.keys()]);
  return [...names].filter((name) => (before.get(name) ?? MISSING) !== (now.get(name) ?? MISSING)).sort();
}
