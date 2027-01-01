/** Reads a check that the user set, and writes what the agent is told about a failure. Pure. */
import { MAX_RETRIES } from '../../shared/types/checks.js';
import type { DoneCheck } from '../../shared/types/checks.js';
import { TIME_LIMIT_MS } from './run-command.js';
import type { CommandEnd } from './run-command.js';

const MAX_COMMAND = 2_000;
const MAX_NAMES = 50;
const MAX_NAME = 1_000;
const CONTROL = /\p{Cc}/u;

/** Throws in words for the user. */
export function readCheck(value: any): DoneCheck {
  const command = typeof value?.command === 'string' ? value.command.trim() : '';
  if (!command) throw new Error('Type a command first.');
  if (command.length > MAX_COMMAND || CONTROL.test(command)) throw new Error(`The command must be one line, with at most ${MAX_COMMAND} characters.`);
  const { protect, retries } = value;
  if (!Array.isArray(protect) || protect.length > MAX_NAMES) throw new Error(`Name at most ${MAX_NAMES} files or folders.`);
  const names = protect.map((name) => {
    if (typeof name !== 'string' || name.length > MAX_NAME || CONTROL.test(name)) throw new Error('Name one file or folder on each line.');
    return name.trim();
  }).filter(Boolean);
  if (!Number.isInteger(retries) || retries < 0 || retries > MAX_RETRIES) throw new Error(`DRAM can send a failure back ${MAX_RETRIES} times at most.`);
  return { command, isOn: value.isOn === true, protect: [...new Set(names)], retries };
}

/** One that is not complete is left out, so that it cannot stop a chat. */
export function readSavedChecks(saved: unknown): Record<string, DoneCheck> {
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {};
  return Object.fromEntries(Object.entries(saved).flatMap(([chatId, check]) => {
    try {
      return [[chatId, readCheck(check)]];
    } catch {
      return [];
    }
  }));
}

export const howItFailed = ({ code, isTooSlow }: CommandEnd) => (isTooSlow
  ? `It did not finish in ${TIME_LIMIT_MS / 60_000} minutes, so DRAM stopped it.`
  : code === null ? 'It was stopped from outside.' : `Exit code ${code}.`);

/** Longer than any run of backticks in the text, so that the text cannot end it. */
export const fenceFor = (text: string) => '`'.repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map(([ticks]) => ticks.length + 1)));

export function failureText({ command, protect }: DoneCheck, end: CommandEnd): string {
  const fence = fenceFor(`${command}\n${end.output}`);
  const block = (text: string) => `${fence}\n${text}\n${fence}`;
  return [
    `DRAM ran the check that says when this work is done, and it failed. ${howItFailed(end)}`,
    block(command),
    end.output ? `The end of its output:\n\n${block(end.output)}` : 'It printed nothing.',
    'Find the cause and fix it. DRAM runs the check again after your turn.',
    ...(protect.length ? [`Do not change these: ${protect.join(', ')}`] : [])
  ].join('\n\n');
}
