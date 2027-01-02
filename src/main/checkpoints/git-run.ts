/**
 * Runs git. `createGit` works on a private store that belongs to DRAM, and the user's folder is only its work tree.
 *
 * Invariants:
 * - There, the project's own `.git` is never used, and neither are the settings of the user or the computer. Nothing
 *   that a project holds can make git start a program. For the project's own git, see `worktrees/project-git.ts`.
 * - Every run ends: it finishes, or `signal` stops it.
 */
import { execFile, spawn } from 'child_process';
import path from 'path';
import { promisify } from 'util';
import { findProgram, killTree } from '../engine/backends/acp-process.js';

const MAX_OUTPUT_BYTES = 64_000_000;
const IS_WINDOWS = process.platform === 'win32';

export interface GitOptions {
  input?: string | Buffer;
  signal?: AbortSignal;
  /** Another index than the store's own. */
  index?: string;
  /** Returns what there is at this size, and stops. Without it, too much output is an error. */
  cutAt?: number;
}

export type Git = (args: string[], options?: GitOptions) => Promise<Buffer>;

/** The full path of git, or null. */
export async function findGit(env: NodeJS.ProcessEnv): Promise<string | null> {
  const program = await findProgram('git', env);
  // On a Mac without the developer tools, this program only opens a window that offers to install them.
  if (process.platform === 'darwin' && program === '/usr/bin/git') {
    return promisify(execFile)('/usr/bin/xcode-select', ['-p']).then(() => program, () => null);
  }
  return program;
}

/** What git reads from the environment would change where and how it works. */
export const withoutGit = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv => Object.fromEntries(Object.entries(env).filter(([name]) => !name.toUpperCase().startsWith('GIT_')));

export function createGit(program: string, store: string, folder: string, baseEnv: NodeJS.ProcessEnv): Git {
  // Started in DRAM's own folder, because Windows also looks for parts of a program in the folder it starts in.
  return startGit(program, path.dirname(store), {
    ...withoutGit(baseEnv),
    GIT_DIR: store,
    GIT_WORK_TREE: folder,
    GIT_CONFIG_NOSYSTEM: '1',
    // Git knows this name on Windows too.
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_LITERAL_PATHSPECS: '1',
    GIT_TERMINAL_PROMPT: '0',
    LC_ALL: 'C'
  });
}

/** `cwd` must be a folder of DRAM's own. */
export function startGit(program: string, cwd: string, env: NodeJS.ProcessEnv): Git {
  return (args, { input, signal, index, cutAt } = {}) => new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const child = spawn(program, args, { cwd, env: index ? { ...env, GIT_INDEX_FILE: index } : env, windowsHide: true });
    const output: Buffer[] = [];
    let size = 0;
    let errors = '';
    const name = args.find((arg, i) => !arg.startsWith('-') && !/^-[cC]$/.test(args[i - 1]));
    const stop = () => { if (IS_WINDOWS) killTree(child); else child.kill('SIGKILL'); };
    const settle = (finish: () => void) => {
      signal?.removeEventListener('abort', onAbort);
      finish();
    };
    const onAbort = () => {
      stop();
      settle(() => reject(signal!.reason));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    child.stdout.on('data', (chunk: Buffer) => {
      if (size > (cutAt ?? MAX_OUTPUT_BYTES)) return;
      output.push(chunk);
      size += chunk.length;
      if (size <= (cutAt ?? MAX_OUTPUT_BYTES)) return;
      stop();
      settle(() => (cutAt ? resolve(Buffer.concat(output).subarray(0, cutAt)) : reject(new Error(`git ${name} said too much`))));
    });
    child.stderr.on('data', (chunk) => { errors = (errors + chunk).slice(0, 2_000); });
    child.on('error', (err) => settle(() => reject(err)));
    child.on('close', (code) => settle(() => (code === 0 ? resolve(Buffer.concat(output)) : reject(new Error(`git ${name} failed: ${errors.trim() || `exit ${code}`}`)))));
    // Git may end before it has read everything. Its exit code says what happened.
    child.stdin.on('error', () => { });
    child.stdin.end(input);
  });
}
