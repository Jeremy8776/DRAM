/**
 * Looks at a folder before an agent opens it, and asks the user about files that can run something there.
 *
 * Invariants:
 * - A file is passed without a question only when the user approved exactly this content before.
 * - A file that cannot be read is asked about every time. It is never passed and never remembered.
 * - Approvals are kept in DRAM's own data, never in the project.
 * - A file in a separate copy of a project counts as the same file in the project. So the user is asked once about one
 *   content, and not again for every copy.
 *
 * This is a check, not a guarantee: it knows the files in `folder-watch-list.ts` and no others, and a
 * file can still change after an agent has opened the folder.
 */
import { createHash } from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import { gitFolders } from '../../git-folders.js';
import { KeyedQueue } from '../../keyed-queue.js';
import { shorten, visible } from './acp-permission.js';
import type { PermissionQuestion } from './acp-permission.js';
import { HARMLESS_GIT_SETTINGS, WATCHED_GIT, WATCHED_PATHS } from './folder-watch-list.js';

const MAX_FILE_BYTES = 1_000_000;
const MAX_FILES_PER_FOLDER = 200;
const EXCERPT_LINES = 12;
const EXCERPT_CHARS = 1_200;
const MAX_APPROVALS = 2_000;
const OPEN = 'open';

export interface FolderApprovals {
  /** The SHA-256 that the user approved for this file, or null. */
  get(file: string): string | null;
  add(hashes: Record<string, string>): Promise<unknown>;
  /** The path in the project, for a path in a separate copy of it. Any other path stays as it is. */
  originOf(file: string): string;
}

export interface FolderFinding {
  file: string;
  why: string;
  /** What can run, word for word. */
  text: string;
  /** Null when the file could not be read, so nothing about it can be remembered. */
  hash: string | null;
  isChanged: boolean;
}

type Ask = (question: PermissionQuestion) => Promise<string | null>;
type OriginOf = FolderApprovals['originOf'];

const same: OriginOf = (file) => file;

export interface FolderGuard {
  /** True when the agent may open the folder. */
  allow(folder: string, agentName: string, ask: Ask, signal?: AbortSignal): Promise<boolean>;
}

export function createFolderApprovals(stateManager: any, originOf = same): FolderApprovals {
  const key = 'folderApprovals';
  const writes = new KeyedQueue();
  const all = (): Record<string, string> => stateManager.get(key) || {};
  return {
    originOf,
    get: (file) => (typeof all()[file] === 'string' ? all()[file] : null),
    add: (hashes) => writes.run(key, async () => {
      const others = Object.entries(all()).filter(([file]) => !(file in hashes));
      await stateManager.set(key, Object.fromEntries([...others, ...Object.entries(hashes)].slice(-MAX_APPROVALS)));
    })
  };
}

// ---- Finding files ---------------------------------------------------------

const isMissing = (err: any) => err.code === 'ENOENT' || err.code === 'ENOTDIR';
const exists = (file: string) => fs.lstat(file).then(() => true, (err) => !isMissing(err));

const keepAll = (text: string) => text;

/** `pick` keeps the part that matters. An empty result means there is nothing to ask. */
async function look(file: string, why: string, pick = keepAll, originOf = same): Promise<FolderFinding[]> {
  if (!await exists(file)) return [];
  const found = { file, why, isChanged: false };
  try {
    const { size } = await fs.stat(file);
    if (size > MAX_FILE_BYTES) throw new Error('it is too large');
    const bytes = await fs.readFile(file);
    const text = pick(bytes.toString('utf8'));
    if (!text.trim()) return [];
    const target = await fs.realpath(file);
    // Without upper and lower case, which mean nothing on Windows.
    const isLink = target.toLowerCase() !== file.toLowerCase();
    // The bytes, because two different files can look the same as text.
    const hash = createHash('sha256').update(originOf(target)).update('\0').update(pick === keepAll ? bytes : text).digest('hex');
    return [{ ...found, text: isLink ? `(a link to ${target})\n${text}` : text, hash }];
  } catch (err) {
    return [{ ...found, text: `DRAM could not read this file: ${err.message}`, hash: null }];
  }
}

/** A file, or every file in a folder. */
async function lookIn(place: string, why: string, isWanted = (_name: string) => true, originOf = same): Promise<FolderFinding[]> {
  const isFolder = await fs.stat(place).then((stat) => stat.isDirectory(), () => false);
  if (!isFolder) return look(place, why, keepAll, originOf);
  let files: string[];
  try {
    const entries = await fs.readdir(place, { recursive: true, withFileTypes: true });
    files = entries.filter((entry) => !entry.isDirectory() && isWanted(entry.name)).map((entry) => path.join(entry.parentPath, entry.name));
    if (files.length > MAX_FILES_PER_FOLDER) throw new Error(`it holds ${files.length} files`);
  } catch (err) {
    return [{ file: place, why, text: `DRAM could not check this folder: ${err.message}`, hash: null, isChanged: false }];
  }
  return (await Promise.all(files.sort().map((file) => look(file, why, keepAll, originOf)))).flat();
}

/** The lines of a git config that are not known to be harmless, each with its section. */
export function unusualGitSettings(text: string): string {
  // A value can go on over several lines and hide where a section starts. That is rare, so show it all.
  if (/\\\r?\n/.test(text)) return text;
  let section = '';
  const unusual: string[] = [];
  for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const header = line.match(/^\s*\[\s*([\w.-]+)(?:\s+"((?:[^"\\]|\\.)*)")?\s*\](.*)$/);
    if (header) section = header[2] === undefined ? header[1] : `${header[1]}.${header[2]}`;
    // A setting may stand on the same line as its section.
    const rest = (header ? header[3] : line).trim();
    if (!rest || rest.startsWith('#') || rest.startsWith(';')) continue;
    const name = rest.match(/^([A-Za-z][\w-]*)\s*(?:=.*)?$/)?.[1];
    if (!name || !HARMLESS_GIT_SETTINGS.test(`${section}.${name}`)) unusual.push(`[${section}] ${rest}`);
  }
  return unusual.join('\n');
}

async function lookAtGit(dotGit: string): Promise<FolderFinding[]> {
  let own: string;
  let shared: string;
  try {
    ({ own, shared } = await gitFolders(dotGit));
  } catch (err) {
    return [{ file: dotGit, why: WATCHED_GIT.config, text: `DRAM could not read this file: ${err.message}`, hash: null, isChanged: false }];
  }
  return (await Promise.all([
    lookIn(path.join(shared, 'hooks'), WATCHED_GIT.hooks, (name) => !name.endsWith('.sample')),
    look(path.join(shared, 'config'), WATCHED_GIT.config, unusualGitSettings),
    look(path.join(own, 'config.worktree'), WATCHED_GIT.config, unusualGitSettings)
  ])).flat();
}

/** The folder, and the ones above it up to the top of its git project, because agents read those too. */
async function foldersToCheck(folder: string): Promise<{ folders: string[]; dotGit: string | null }> {
  const folders: string[] = [];
  for (let each = path.resolve(folder); ; each = path.dirname(each)) {
    folders.push(each);
    const dotGit = path.join(each, '.git');
    if (await exists(dotGit)) return { folders, dotGit };
    if (path.dirname(each) === each) return { folders: folders.slice(0, 1), dotGit: null };
  }
}

/** Everything in the folder that the user has not approved as it is now. */
export async function findUnapproved(folder: string, approvals: FolderApprovals): Promise<FolderFinding[]> {
  const { originOf } = approvals;
  const { folders, dotGit } = await foldersToCheck(folder);
  const found = await Promise.all([
    ...folders.flatMap((each) => WATCHED_PATHS.map(({ path: name, why }) => lookIn(path.join(each, name), why, undefined, originOf))),
    ...(dotGit ? [lookAtGit(dotGit)] : [])
  ]);
  return found.flat()
    .filter(({ file, hash }) => hash === null || approvals.get(originOf(file)) !== hash)
    .map((finding) => ({ ...finding, isChanged: approvals.get(originOf(finding.file)) !== null }));
}

// ---- Asking ----------------------------------------------------------------

function describe(folder: string, { file, why, text, hash, isChanged }: FolderFinding): string {
  const label = hash === null ? 'CANNOT BE CHECKED' : isChanged ? 'CHANGED' : 'NEW';
  const lines = text.trim().split('\n');
  const excerpt = lines.slice(0, EXCERPT_LINES).join('\n').slice(0, EXCERPT_CHARS);
  const isCut = excerpt.length < text.trim().length;
  return `${label}: ${path.relative(folder, file)}\n${why}\n\n${excerpt}${isCut ? '\n... THERE IS MORE. Open the whole files below.' : ''}`;
}

export function folderQuestion(agentName: string, folder: string, findings: FolderFinding[]): PermissionQuestion {
  const files = findings.length === 1 ? 'One file there' : `${findings.length} files there`;
  return {
    title: 'Open this folder?',
    message: `${agentName} is about to work in ${visible(folder)}. ${files} can run programs, or let an agent do more without asking you. Open the folder only if you know why ${findings.length === 1 ? 'it is' : 'they are'} there.`,
    detail: shorten(visible(findings.map((finding) => describe(folder, finding)).join('\n\n----\n\n'))),
    raw: shorten(visible(findings.map(({ file, text }) => `==== ${file}\n${text}`).join('\n\n'))),
    rawLabel: findings.length === 1 ? 'Show the whole file' : 'Show the whole files',
    choices: [
      { id: 'no', label: 'Do not open it', tone: 'no', lasting: false },
      { id: OPEN, label: 'Open the folder', tone: 'yes', lasting: false }
    ]
  };
}

export function createFolderGuard(approvals: FolderApprovals): FolderGuard {
  /** One chat at a time in each project, so that two chats there give one question, not two. */
  const queue = new KeyedQueue();

  async function check(folder: string, agentName: string, ask: Ask, signal?: AbortSignal): Promise<boolean> {
    const unreadable = new Set<string>();
    for (;;) {
      // Looks again after each answer, because a file may change while the question is open.
      const findings = (await findUnapproved(folder, approvals)).filter(({ file, hash }) => hash !== null || !unreadable.has(file));
      if (signal?.aborted) return false;
      if (findings.length === 0) return true;
      if (await ask(folderQuestion(agentName, folder, findings)) !== OPEN || signal?.aborted) return false;
      await approvals.add(Object.fromEntries(findings.filter(({ hash }) => hash !== null).map(({ file, hash }) => [approvals.originOf(file), hash as string])));
      for (const { file, hash } of findings) if (hash === null) unreadable.add(file);
    }
  }

  return {
    async allow(folder, agentName, ask, signal) {
      const project = (await foldersToCheck(folder)).folders.at(-1)!;
      return queue.run(project, () => check(folder, agentName, ask, signal), signal).catch((err) => {
        if (signal?.aborted) return false;
        throw err;
      });
    }
  };
}
