/**
 * Collects the rules for files that DRAM must not copy. Git reads the `.gitignore` files in the folder by itself. The
 * ones above it, and the project's own list, are out of its sight, because DRAM's store is another git project.
 */
import fs from 'fs/promises';
import path from 'path';
import { gitFolders } from '../git-folders.js';

/** Folders that a tool fills and can fill again. A `.gitignore` in the folder can bring them back. */
const ALWAYS = ['node_modules/', '.venv/', 'venv/', '__pycache__/'];

const readLines = (file: string) => fs.readFile(file, 'utf8').then((text) => text.split(/\r?\n/), () => []);

/** Null when the name has something in it that this does not understand. */
function matches(pattern: string, name: string): boolean | null {
  if (/[[\]\\]/.test(pattern)) return null;
  const source = pattern.replace(/[.+^${}()|]/g, '\\$&').replace(/\*+/g, '.*').replace(/\?/g, '.');
  return new RegExp(`^${source}$`).test(name);
}

/** A rule from a folder above, as it reads in the folder `inner` below it. Null when it says nothing about that one. */
export function moveRuleDown(line: string, inner: string): string | null {
  const rule = line.trimEnd();
  if (!rule || rule.startsWith('#')) return null;
  const [not, body] = rule.startsWith('!') ? ['!', rule.slice(1)] : ['', rule];
  // Without a slash in it, a rule counts at every depth.
  if (!body.replace(/\/$/, '').includes('/')) return rule;
  const parts = body.replace(/^\//, '').split('/');
  for (const name of inner.split('/')) {
    if (parts[0] === '**') return `${not}${parts.join('/')}`;
    // With nothing after it, the rule is about the folder itself. The user chose to work there.
    if (parts.length < 2 || parts[1] === '' || !matches(parts[0], name)) return null;
    parts.shift();
  }
  return `${not}/${parts.join('/')}`;
}

export async function readIgnoreRules(folder: string): Promise<string[]> {
  const above: string[][] = [];
  for (let each = folder; ; each = path.dirname(each)) {
    const inner = path.relative(each, folder).split(path.sep).join('/');
    const lines = inner ? await readLines(path.join(each, '.gitignore')) : [];
    const isTop = await fs.stat(path.join(each, '.git')).then(() => true, () => false);
    if (isTop) {
      const git = await gitFolders(path.join(each, '.git')).catch(() => null);
      if (git) lines.unshift(...await readLines(path.join(git.shared, 'info', 'exclude')));
    }
    above.unshift(inner ? lines.map((line) => moveRuleDown(line, inner)).filter((line) => line !== null) : lines);
    if (isTop) return [...ALWAYS, ...above.flat()];
    // No project, so what lies above has nothing to do with this folder.
    if (path.dirname(each) === each) return ALWAYS;
  }
}
