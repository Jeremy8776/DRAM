/**
 * Finds, starts and stops an agent's command line program.
 *
 * Invariants:
 * - The program is started by its full path. Windows looks in the working folder first when given a
 *   bare name, and that folder holds files the agent or others wrote.
 * - No shell reads the arguments, with one exception: Windows can only run a batch file (`.cmd`, as
 *   npm installs) through cmd.exe. There, anything that cannot be quoted safely is refused.
 * - Stopping ends the program and everything it started.
 */
import { spawn, spawnSync } from 'child_process';
import type { ChildProcessWithoutNullStreams } from 'child_process';
import fs from 'fs/promises';
import path from 'path';

const IS_WINDOWS = process.platform === 'win32';
/** What a command name can stand for on Windows, in the order Windows itself prefers. */
const WINDOWS_PROGRAM = /\.(com|exe|bat|cmd)$/i;
const WINDOWS_EXTENSIONS = ['.com', '.exe', '.bat', '.cmd'];
const BATCH_FILE = /\.(bat|cmd)$/i;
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

/** The full folders on the PATH. A relative one depends on the working folder, so it is left out. */
export function pathFolders(env: NodeJS.ProcessEnv): string[] {
  // A copied environment is case sensitive, and Windows calls this variable "Path".
  const pathKey = Object.keys(env).find((key) => key.toUpperCase() === 'PATH');
  return String(env[pathKey || 'PATH'] || '').split(path.delimiter).filter((folder) => path.isAbsolute(folder));
}

/** Full path of `command`, or null when it is not installed. */
export async function findProgram(command: string, env: NodeJS.ProcessEnv): Promise<string | null> {
  const names = IS_WINDOWS && !WINDOWS_PROGRAM.test(command) ? WINDOWS_EXTENSIONS.map((ext) => command + ext) : [command];
  const folders = path.isAbsolute(command) ? [''] : pathFolders(env);
  for (const folder of folders) {
    for (const name of names) {
      const file = folder ? path.join(folder, name) : name;
      if (path.isAbsolute(file) && await isProgram(file)) return file;
    }
  }
  return null;
}

const systemProgram = (name: string) => path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', name);

/**
 * Quotes one value for a batch file's command line. Inside quotes, `&`, `|`, `<`, `>` and `^` are
 * plain text, both here and when the batch file passes its arguments on. A quote ends that
 * protection, `%` and `!` insert variables even inside quotes, and a line break ends the command.
 * cmd.exe has no reliable way to escape those, so they are refused.
 */
function quoteForBatch(value: string): string {
  if (/["%!\r\n\0]/.test(value)) {
    throw new Error(`DRAM cannot safely start a .cmd program with a quote, %, ! or line break in its path or arguments: ${JSON.stringify(value)}`);
  }
  // The program behind the batch file reads a backslash before the closing quote as an escape.
  return `"${value.replace(/\\+$/, '$&$&')}"`;
}

/** What to start for `file`. Throws when it is a batch file and something cannot be quoted. */
function launchCommand(file: string, args: string[], env: NodeJS.ProcessEnv) {
  if (!IS_WINDOWS || !BATCH_FILE.test(file)) return { file, args, env, windowsVerbatimArguments: false };
  const line = [file, ...args].map(quoteForBatch).join(' ');
  return {
    file: systemProgram('cmd.exe'),
    // /d skips the user's AutoRun commands, /v:off turns `!` variables off, and /s removes only the outer quotes.
    args: ['/d', '/v:off', '/s', '/c', `"${line}"`],
    // npm's batch files start a bare `node`, which cmd.exe would look for in the working folder first.
    env: { ...env, NoDefaultCurrentDirectoryInExePath: '1' },
    windowsVerbatimArguments: true
  };
}

export function startProgram(file: string, args: string[], cwd: string, env: NodeJS.ProcessEnv): ChildProcessWithoutNullStreams {
  const launch = launchCommand(file, args, env);
  return spawn(launch.file, launch.args, {
    cwd,
    env: launch.env,
    windowsVerbatimArguments: launch.windowsVerbatimArguments,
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
    spawnSync(systemProgram('taskkill.exe'), ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore', timeout: 5000 });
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
