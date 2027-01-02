/**
 * Keeps copies of one folder as it was at certain moments, in a git store of its own.
 *
 * Invariants:
 * - Files are copied byte for byte. Nothing that a project says about line ends or filters counts here.
 * - Only what really lies in the folder is copied. What is left out is named, and never shown as a change.
 * - One task at a time, through `inTurn`. The index belongs to whoever has the turn.
 */
import fs from 'fs/promises';
import path from 'path';
import { KeyedQueue } from '../keyed-queue.js';
import { readChanges, readLines } from './diff-text.js';
import type { CountedChange, Entry, PathChange } from './diff-text.js';
import type { Git } from './git-run.js';
import { readIgnoreRules } from './ignore-rules.js';
import { MAX_FILE_BYTES, MAX_FILES, MAX_TOTAL_BYTES, NoCopies } from './limits.js';

export interface Copy {
  /** Git's name for the whole folder at that moment. */
  tree: string;
  /** What was left out. A folder ends with `/`. */
  notCopied: string[];
}

/** Where git must not change a byte, and must not believe what a project says about a file. */
const ATTRIBUTES = '* -text !eol -ident !filter !working-tree-encoding !diff !merge\n';
const SETTINGS = `[core]
\tautocrlf = false
\tsymlinks = true
\tlongpaths = true
\tcompression = 1
\tfsync = none
[gc]
\tauto = 0
`;
/** Puts all new copies of one run in one file. With one file for each, 20,000 took 4 minutes on Windows, not 7 seconds. */
const IN_ONE_PACK = ['-c', 'core.bigFileThreshold=1'];
const MAX_PATCH_BYTES = 1_000_000;
const AT_ONCE = 32;
const MAX_KNOWN = 500;

const isCovered = (file: string, notCopied: string[]) => !notCopied.some((each) => (each.endsWith('/') ? file.startsWith(each) : file === each));
const joined = (paths: string[]) => paths.map((each) => `${each}\0`).join('');

export async function inBatches<T, R>(items: T[], run: (item: T) => Promise<R>, size = AT_ONCE): Promise<R[]> {
  const results: R[] = [];
  for (let i = 0; i < items.length; i += size) results.push(...await Promise.all(items.slice(i, i + size).map(run)));
  return results;
}

/**
 * Finds the link that a file lies behind. Git walks through a Windows junction as if it were a folder, and what is
 * there can be anywhere on the computer.
 */
export function linkFinder(root: string): (file: string) => Promise<string | null> {
  const known = new Map<string, Promise<string | null>>([['.', Promise.resolve(null)]]);
  const look = (folder: string): Promise<string | null> => {
    let answer = known.get(folder);
    if (!answer) {
      answer = look(path.posix.dirname(folder)).then(async (above) => above
        ?? (await fs.lstat(path.join(root, folder)).then((stat) => stat.isSymbolicLink(), () => false) ? `${folder}/` : null));
      known.set(folder, answer);
    }
    return answer;
  };
  return (file) => look(path.posix.dirname(file));
}

export class CopyStore {
  /** The user's folder. */
  readonly folder: string;
  /** DRAM's folder for this store. */
  readonly place: string;
  private git: Git;
  private queue = new KeyedQueue();
  private isReady = false;
  /** The tree that the index stands for now. */
  private latest: string | null = null;
  /** What differs between two copies never changes. */
  private known = new Map<string, Promise<Buffer>>();

  constructor(folder: string, place: string, createGit: (store: string, folder: string) => Git) {
    this.folder = folder;
    this.place = place;
    this.git = createGit(path.join(place, 'git'), folder);
  }

  inTurn<T>(task: () => Promise<T>): Promise<T> {
    return this.queue.run('', task);
  }

  /** Copies what changed since the last time. */
  async take(signal?: AbortSignal): Promise<Copy> {
    await this.open(signal);
    for (let tries = 1; ; tries++) {
      const { copy, drop, notCopied } = await this.look(signal);
      try {
        if (drop.length > 0) {
          this.latest = null;
          // Not with `--index-info`. That does not look at the folder, and then hides edits of the same second.
          await this.git(['update-index', '--force-remove', '-z', '--stdin'], { input: joined(drop), signal });
        }
        if (copy.length > 0) {
          this.latest = null;
          await this.git([...IN_ONE_PACK, 'update-index', '--add', '--remove', '--replace', '-z', '--stdin'], { input: joined(copy), signal });
        }
        this.latest ??= await this.keepTree(signal);
        return { tree: this.latest, notCopied };
      } catch (err) {
        // A file can go away, or be locked, between the look and the copy.
        if (signal?.aborted || tries > 1) throw err;
      }
    }
  }

  async changes(before: Copy, after: Copy): Promise<CountedChange[]> {
    if (before.tree === after.tree) return [];
    const name = `${before.tree} ${after.tree}`;
    let asked = this.known.get(name);
    if (!asked) {
      asked = this.git(['diff-tree', '-r', '-z', '--raw', '--numstat', '--no-renames', before.tree, after.tree]);
      if (this.known.size >= MAX_KNOWN) this.known.clear();
      this.known.set(name, asked);
      asked.catch(() => this.known.delete(name));
    }
    const output = await asked;
    const notCopied = [...before.notCopied, ...after.notCopied];
    return readChanges(output.toString('utf8')).filter((change) => isCovered(change.path, notCopied));
  }

  async lines(before: string, after: string, file: string) {
    const { text, isCut } = await this.patch(before, after, file);
    return readLines(text, isCut);
  }

  /** What changed in one file, as git writes it. */
  async patch(before: string, after: string, file: string): Promise<{ text: string; isCut: boolean }> {
    const patch = await this.git(['diff-tree', '-p', '-U3', '--no-renames', '--no-ext-diff', '--no-textconv', '--no-color', before, after, '--', file], { cutAt: MAX_PATCH_BYTES });
    return { text: patch.toString('utf8'), isCut: patch.length >= MAX_PATCH_BYTES };
  }

  /** The same for two contents, without the lines around each change. Null when it is too long. */
  async between(before: string, after: string): Promise<string | null> {
    if (before === after) return '';
    const patch = await this.git(['diff', '-U0', '--no-ext-diff', '--no-textconv', '--no-color', before, after], { cutAt: MAX_PATCH_BYTES });
    return patch.length >= MAX_PATCH_BYTES ? null : patch.toString('utf8');
  }

  read({ oid }: Entry): Promise<Buffer> {
    return this.git(['cat-file', 'blob', oid]);
  }

  async keepContent(content: Buffer): Promise<string> {
    return (await this.git(['hash-object', '-w', '--stdin'], { input: content })).toString().trim();
  }

  /** Keeps the content of these files from being cleaned up, and returns the tree that does so. */
  async keepEntries(files: Pick<PathChange, 'path' | 'before'>[]): Promise<string> {
    const index = path.join(this.place, 'undo-index');
    await fs.rm(index, { force: true });
    const input = files.flatMap(({ path: file, before }) => (before ? [`${before.mode} ${before.oid}\t${file}\0`] : [])).join('');
    await this.git(['update-index', '-z', '--add', '--index-info'], { input, index });
    return this.keepTree(undefined, index);
  }

  /** Forgets every copy except these and the latest one. */
  async clean(trees: Set<string>): Promise<void> {
    await this.open();
    const names = (await this.git(['for-each-ref', '--format=%(refname)'])).toString().split('\n').filter(Boolean);
    const old = names.filter((name) => !trees.has(path.posix.basename(name)));
    await this.git(['update-ref', '--stdin'], { input: old.map((name) => `delete ${name}\n`).join('') });
    await this.git(['repack', '-a', '-d', '-q', '--window=0']);
    await this.git(['prune', '--expire=now']);
    // Its name may just have been removed.
    this.latest = null;
  }

  async size(): Promise<number> {
    return folderSize(this.place);
  }

  // ---- Looking at the folder -----------------------------------------------

  private async open(signal?: AbortSignal): Promise<void> {
    const store = path.join(this.place, 'git');
    if (!this.isReady) {
      await fs.mkdir(this.place, { recursive: true });
      if (!await fs.stat(path.join(store, 'info', 'attributes')).catch(() => null)) {
        await fs.rm(store, { recursive: true, force: true });
        await this.git(['init', '-q', '--template=', '--object-format=sha1'], { signal });
        await fs.appendFile(path.join(store, 'config'), SETTINGS);
        await fs.mkdir(path.join(store, 'info'), { recursive: true });
        // Last, because it says that the rest is there.
        await fs.writeFile(path.join(store, 'info', 'attributes'), ATTRIBUTES);
      }
      this.isReady = true;
    }
    // Left behind by a run that was stopped. Only this process uses the store, one task at a time.
    await fs.rm(path.join(store, 'index.lock'), { force: true });
    await fs.writeFile(path.join(store, 'info', 'exclude'), `${(await readIgnoreRules(this.folder)).join('\n')}\n`);
  }

  private async look(signal?: AbortSignal): Promise<{ copy: string[]; drop: string[]; notCopied: string[] }> {
    const output = await this.git(['ls-files', '-z', '-t', '-m', '-d', '-o', '--exclude-standard'], { signal });
    const isNew = new Map<string, boolean>();
    for (const line of output.toString('utf8').split('\0')) if (line) isNew.set(line.slice(2), line.startsWith('?'));

    const isLink = linkFinder(this.folder);
    const notCopied = new Set<string>();
    const wanted: string[] = [];
    const drop: string[] = [];
    const leaveOut = (file: string, name = file) => {
      notCopied.add(name);
      if (!isNew.get(file)) drop.push(file);
    };
    for (const file of isNew.keys()) {
      // Git names another git project as one folder, and does not look inside.
      if (file.endsWith('/')) notCopied.add(file);
      else {
        const link = await isLink(file);
        if (link) leaveOut(file, link);
        else wanted.push(file);
      }
    }
    if (wanted.length > MAX_FILES) throw new NoCopies(`This chat's folder has more than ${MAX_FILES.toLocaleString('en-GB')} files to copy, which is too many. Name what you do not need in a .gitignore file there.`);

    let total = 0;
    const copy: string[] = [];
    const sizes = await inBatches(wanted, (file) => this.sizeToCopy(file));
    sizes.forEach((size, i) => {
      if (size === null) return leaveOut(wanted[i]);
      if (size === 'gone') return drop.push(wanted[i]);
      total += size;
      copy.push(wanted[i]);
    });
    if (total > MAX_TOTAL_BYTES) throw new NoCopies(`This chat's folder has more than ${MAX_TOTAL_BYTES / 1_000_000} MB to copy, which is too much. Name what you do not need in a .gitignore file there.`);
    return { copy, drop, notCopied: [...notCopied].sort() };
  }

  /** Null when the file cannot be copied. */
  private async sizeToCopy(file: string): Promise<number | 'gone' | null> {
    const full = path.join(this.folder, file);
    try {
      const stat = await fs.lstat(full);
      // A folder took the place of the file.
      if (stat.isDirectory()) return 'gone';
      if (stat.isSymbolicLink()) return 0;
      if (!stat.isFile() || stat.size > MAX_FILE_BYTES) return null;
      await (await fs.open(full, 'r')).close();
      return stat.size;
    } catch (err) {
      return err.code === 'ENOENT' || err.code === 'ENOTDIR' ? 'gone' : null;
    }
  }

  private async keepTree(signal?: AbortSignal, index?: string): Promise<string> {
    const tree = (await this.git(['write-tree'], { signal, index })).toString().trim();
    await this.git(['update-ref', `refs/dram/${tree}`, tree], { signal });
    return tree;
  }
}

export async function folderSize(folder: string): Promise<number> {
  const entries = await fs.readdir(folder, { recursive: true, withFileTypes: true }).catch(() => []);
  const sizes = await inBatches(entries.filter((each) => each.isFile()), (each) => fs.stat(path.join(each.parentPath, each.name)).then(({ size }) => size, () => 0));
  return sizes.reduce((sum, size) => sum + size, 0);
}
