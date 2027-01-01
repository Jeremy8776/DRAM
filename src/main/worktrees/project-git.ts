/**
 * Runs git in the user's own project, to make a worktree there.
 *
 * Invariant: nothing that the project holds can make git start a program or use the network here. Hooks, the file
 * monitor and the project's own filters are switched off. The user's own filters stay, because they are the user's.
 */
import fs from 'fs/promises';
import path from 'path';
import { startGit, withoutGit } from '../checkpoints/git-run.js';
import type { Git } from '../checkpoints/git-run.js';
import { NoCopies } from '../checkpoints/limits.js';

export const NOT_A_PROJECT = 'This folder is not in a git project, so DRAM cannot make a separate copy of it.';
const NO_COMMIT = 'This git project has no commit yet. Make one first, and then DRAM can make a separate copy.';
const NOT_TRUSTED = 'Git does not trust this folder, because it belongs to another user of this computer. So DRAM makes no separate copy of it.';
const SPARSE = 'Git keeps only a part of this project in the folder (a sparse checkout). DRAM cannot make a separate copy of that yet.';
const ODD_FILTER = 'This git project has a filter with a name that DRAM cannot switch off safely. So DRAM makes no separate copy of it.';

const FILTER = /^filter\.(.+)\.(clean|smudge|process|required)$/is;

export interface Project {
  /** The top folder of the project. */
  top: string;
  /** From there to the folder that was asked about. Empty for the top itself. */
  inner: string;
  /** Where git keeps the history that all worktrees share. */
  history: string;
  commit: string;
}

interface Setting { scope: string; name: string; value: string }

function readSettings(output: Buffer): Setting[] {
  const parts = output.toString('utf8').split('\0');
  const settings: Setting[] = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const [name, ...value] = parts[i + 1].split('\n');
    settings.push({ scope: parts[i], name, value: value.join('\n') });
  }
  return settings;
}

const isOwn = ({ scope }: Setting) => scope === 'local' || scope === 'worktree';

/** `place` is an empty folder of DRAM's own, or one without programs in it. */
function runner(program: string, place: string, env: NodeJS.ProcessEnv): Git {
  const settings = ['core.fsmonitor=false', `core.hooksPath=${path.join(place, 'no-hooks')}`, 'submodule.recurse=false', 'core.longpaths=true', 'gc.auto=0', 'maintenance.auto=false'];
  const git = startGit(program, place, {
    ...withoutGit(env),
    // A project that fetches its files only when they are needed would start programs for that.
    GIT_NO_LAZY_FETCH: '1',
    GIT_ALLOW_PROTOCOL: 'none',
    GIT_TERMINAL_PROMPT: '0',
    GIT_LITERAL_PATHSPECS: '1',
    LC_ALL: 'C'
  });
  return (args, options) => git([...settings.flatMap((each) => ['-c', each]), ...args], options);
}

/** Git for this folder, which can be a project or one of its worktrees. */
export async function openProject(program: string, place: string, folder: string, env: NodeJS.ProcessEnv): Promise<{ git: Git; settings: Setting[] }> {
  const run = runner(program, place, env);
  const settings = readSettings(await run(['-C', folder, 'config', '-z', '--show-scope', '--list']));
  const filters = new Set(settings.filter(isOwn).flatMap(({ name }) => name.match(FILTER)?.[1] ?? []));
  if ([...filters].some((name) => name.includes('='))) throw new NoCopies(ODD_FILTER);
  // shortcut: files of a filter that only this project knows, such as Git LFS set up with --local, can show as changed.
  const off = [...filters].flatMap((name) => ['clean=', 'smudge=', 'process=', 'required=false'].flatMap((each) => ['-c', `filter.${name}.${each}`]));
  return { git: (args, options) => run([...off, '-C', folder, ...args], options), settings };
}

/** Git for a project whose folder may be gone. */
export const openHistory = (program: string, place: string, history: string, env: NodeJS.ProcessEnv): Git => {
  const run = runner(program, place, env);
  return (args, options) => run([`--git-dir=${history}`, ...args], options);
};

/** Throws `NoCopies`, with the reason, when this folder cannot have a worktree. */
export async function findProject(program: string, place: string, folder: string, env: NodeJS.ProcessEnv): Promise<Project> {
  const real = await fs.realpath(folder);
  const run = runner(program, place, env);
  const found = await run(['-C', real, 'rev-parse', '--is-inside-work-tree', '--git-common-dir', '--show-cdup', '--show-prefix']).catch((err) => {
    if (/not a git repository/i.test(err.message)) throw new NoCopies(NOT_A_PROJECT);
    if (/dubious ownership/i.test(err.message)) throw new NoCopies(NOT_TRUSTED);
    throw err;
  });
  const [isInside, history, up, inner] = found.toString('utf8').split(/\r?\n/);
  if (isInside !== 'true') throw new NoCopies(NOT_A_PROJECT);
  const { git, settings } = await openProject(program, place, real, env);
  if (settings.some(({ name, value }) => name === 'core.sparsecheckout' && /^(true|yes|on|1)?$/i.test(value))) throw new NoCopies(SPARSE);
  const commit = await git(['rev-parse', '--verify', '-q', 'HEAD^{commit}']).then((output) => output.toString().trim(), () => '');
  if (!commit) throw new NoCopies(NO_COMMIT);
  return { top: path.resolve(real, up), inner: inner.replace(/\/$/, ''), history: path.resolve(real, history), commit };
}
