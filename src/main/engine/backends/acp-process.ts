/**
 * Finds, starts and stops an agent's command line program.
 *
 * Invariants:
 * - The program is started by its full path, never through a shell. Windows looks in the working
 *   folder first when given a bare name, and that folder holds files the agent or others wrote.
 * - Stopping ends the program and everything it started.
 */
import { spawn, spawnSync } from 'child_process';
import type { ChildProcessWithoutNullStreams } from 'child_process';
import fs from 'fs/promises';
import path from 'path';

const IS_WINDOWS = process.platform === 'win32';
/** How long an agent gets to save its work after its input closes. Below the 2 seconds DRAM allows at quit. */
const GRACE_MS = 1500;

async function isProgram(file: string): Promise<boolean> {
  try {
    if (!(await fs.stat(file)).isFile()) return false;
    await fs.access(file, IS_WINDOWS ? fs.constants.F_OK : fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Full path of `command`, or null when it is not installed.
 * shortcut: `.cmd` shims (most npm tools) are not found, because Windows only runs them through a
 * shell. Add that, with safe quoting, when the first agent that needs it is registered.
 */
export async function findProgram(command: string, env: NodeJS.ProcessEnv): Promise<string | null> {
  const names = IS_WINDOWS && !/\.(exe|com)$/i.test(command) ? [`${command}.exe`, `${command}.com`] : [command];
  // A copied environment is case sensitive, and Windows calls this variable "Path".
  const pathKey = Object.keys(env).find((key) => key.toUpperCase() === 'PATH');
  const folders = path.isAbsolute(command) ? [''] : String(env[pathKey || 'PATH'] || '').split(path.delimiter);
  for (const folder of folders) {
    if (folder && !path.isAbsolute(folder)) continue;
    for (const name of names) {
      const file = folder ? path.join(folder, name) : name;
      if (path.isAbsolute(file) && await isProgram(file)) return file;
    }
  }
  return null;
}

export function startProgram(file: string, args: string[], cwd: string, env: NodeJS.ProcessEnv): ChildProcessWithoutNullStreams {
  return spawn(file, args, {
    cwd,
    env,
    windowsHide: true,
    // Its own process group on macOS and Linux, so that the whole group can be stopped.
    detached: !IS_WINDOWS,
    // 'overlapped' is 'pipe' outside Windows. On Windows, a plain pipe can only do one thing at a time.
    // While the agent waits for input, any program it starts that inherits the pipe hangs until the
    // next message. That stopped `session/new` for good in an agent that runs git (01/01/2027).
    stdio: ['overlapped', 'pipe', 'pipe']
  }) as ChildProcessWithoutNullStreams;
}

const hasExited = (child: ChildProcessWithoutNullStreams) => child.exitCode !== null || child.signalCode !== null;

/** Stops the program and its children now. Synchronous, so that it also works while DRAM exits. */
export function killTree(child: ChildProcessWithoutNullStreams): void {
  if (!child.pid || hasExited(child)) return;
  if (IS_WINDOWS) {
    const taskkill = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
    spawnSync(taskkill, ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore', timeout: 5000 });
    return;
  }
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    child.kill('SIGKILL');
  }
}

/** Closes the program's input, which tells an ACP agent to finish, then stops whatever is left. */
export async function stopProgram(child: ChildProcessWithoutNullStreams, graceMs = GRACE_MS): Promise<void> {
  if (!child.pid || hasExited(child)) return;
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
  child.stdin.end();
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<'late'>((resolve) => { timer = setTimeout(() => resolve('late'), graceMs); });
  if (await Promise.race([exited, late]) === 'late') {
    killTree(child);
    await Promise.race([exited, new Promise((resolve) => { setTimeout(resolve, 1000).unref(); })]);
  }
  clearTimeout(timer);
}
