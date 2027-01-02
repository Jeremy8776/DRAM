/**
 * Runs one command line of the user's own in a folder, and keeps the end of what it prints.
 *
 * Invariants:
 * - The line goes to the system's shell as it is, because the user typed it as they would in a terminal. Never pass
 *   text here that came from an agent or a project file.
 * - It always ends: by itself, at the time limit, or when `signal` is aborted. The last two also end what it started.
 */
import { spawn } from 'child_process';
import path from 'path';
import { stripVTControlCharacters } from 'util';
import { killTree } from '../engine/backends/acp-process.js';

const IS_WINDOWS = process.platform === 'win32';
/** More than is shown, because colours and progress bars are taken out of it. */
const KEEP_CHARS = 64_000;
const SHOW_CHARS = 3_000;
/** A program that the command left running can hold the output open for ever. */
const CLOSE_GRACE_MS = 1_000;
/** A command can print thousands of lines in a second. */
const TELL_EVERY_MS = 500;

export interface RunOptions {
  limitMs: number;
  /** Gets the end of the output now and then while the command runs. */
  onOutput?(output: string): void;
}

export interface CommandEnd {
  /** Null when it was stopped. */
  code: number | null;
  output: string;
  isTooSlow: boolean;
}

/** The last lines, as a terminal would show them. */
export function endOfOutput(text: string, max = SHOW_CHARS): string {
  const lines = stripVTControlCharacters(text).replace(/\r+\n/g, '\n').split('\n')
    // A progress bar writes over its own line.
    .map((line) => line.slice(line.replace(/\r+$/, '').lastIndexOf('\r') + 1).trimEnd());
  const clean = lines.join('\n').trim();
  if (clean.length <= max) return clean;
  const end = clean.slice(-max);
  const firstBreak = end.indexOf('\n');
  return firstBreak >= 0 && firstBreak < max / 2 ? end.slice(firstBreak + 1) : end;
}

function start(command: string, folder: string, env: NodeJS.ProcessEnv) {
  const options = { cwd: folder, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] as ['ignore', 'pipe', 'pipe'] };
  if (!IS_WINDOWS) return spawn('/bin/sh', ['-c', command], { ...options, detached: true });
  const shell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe');
  // /d skips the user's AutoRun commands, and /s removes only the outer quotes.
  return spawn(shell, ['/d', '/s', '/c', `"${command}"`], { ...options, windowsVerbatimArguments: true });
}

export function runCommand(command: string, folder: string, signal: AbortSignal, env: NodeJS.ProcessEnv, { limitMs, onOutput }: RunOptions): Promise<CommandEnd> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return resolve({ code: null, output: '', isTooSlow: false });
    const child = start(command, folder, env);
    let text = '';
    let isTooSlow = false;
    let grace: NodeJS.Timeout | undefined;
    let news: NodeJS.Timeout | undefined;
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8');
      stream.on('data', (chunk) => {
        text = (text + chunk).slice(-KEEP_CHARS);
        if (onOutput) news ??= setTimeout(() => {
          news = undefined;
          onOutput(endOfOutput(text));
        }, TELL_EVERY_MS);
      });
    }
    const stop = () => killTree(child);
    const limit = setTimeout(() => {
      isTooSlow = true;
      stop();
    }, limitMs);
    signal.addEventListener('abort', stop, { once: true });
    const settle = (finish: () => void) => {
      clearTimeout(limit);
      clearTimeout(grace);
      clearTimeout(news);
      signal.removeEventListener('abort', stop);
      child.stdout.destroy();
      child.stderr.destroy();
      finish();
    };
    const end = (code: number | null) => settle(() => resolve({ code: isTooSlow || signal.aborted ? null : code, output: endOfOutput(text), isTooSlow }));
    child.once('error', (err) => settle(() => reject(err)));
    child.once('exit', (code) => { grace = setTimeout(() => end(code), CLOSE_GRACE_MS); });
    child.once('close', end);
  });
}
