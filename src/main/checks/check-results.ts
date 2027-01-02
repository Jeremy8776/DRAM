/**
 * How the last check of each chat ended, in one small file, so that the user still sees it after a restart.
 *
 * Invariants:
 * - Nothing here is ever run. The command comes from the user's own settings, also after a restart.
 * - A check that was going on when DRAM closed comes back as failed, and says so.
 * - A file that cannot be read costs only the old results. It does not stop a chat.
 */
import fs from 'fs';
import path from 'path';
import type { CheckResult } from '../../shared/types/checks.js';
import type { Prints } from './protected-files.js';
import type { CommandEnd } from './run-command.js';

export interface KeptResult {
  result: CheckResult;
  /** The last failure, which the user can still send. */
  end: CommandEnd | null;
  /** The files that must not change, as they were then. So a change that came after it is still noticed. */
  prints: Prints | null;
}

export interface ResultStore {
  load(): Map<string, KeptResult>;
  keep(chatId: string, kept: KeptResult | null): void;
}

const PHASES = ['running', 'sent', 'passed', 'failed', 'refused'];
const areTexts = (...values: unknown[]) => values.every((value) => typeof value === 'string');

function isKept(value: any): boolean {
  const { result, end, prints } = value ?? {};
  return PHASES.includes(result?.phase) && areTexts(result.command, result.output, result.why) && Number.isInteger(result.run) && Number.isInteger(result.runs) && typeof result.canSend === 'boolean'
    && (end === null || (areTexts(end?.output) && typeof end.isTooSlow === 'boolean' && (end.code === null || Number.isInteger(end.code))))
    && (prints === null || (Array.isArray(prints) && prints.every((each) => Array.isArray(each) && each.length === 2 && areTexts(...each))));
}

/** What is left of it after DRAM was closed. */
function afterRestart({ result, end, prints }: KeptResult): KeptResult {
  if (result.phase === 'running') return { result: { ...result, phase: 'failed', output: '', why: 'DRAM closed before the command was done.', canSend: false }, end: null, prints };
  if (result.phase === 'sent') return { result: { ...result, phase: 'failed', why: `${result.why} DRAM closed before the agent was done with it.`.trim(), canSend: end !== null }, end, prints };
  return { result, end, prints };
}

export function createCheckResults(file: string, debugLog: (...args: any[]) => void): ResultStore {
  let all = new Map<string, KeptResult>();
  const write = () => {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(`${file}.tmp`, JSON.stringify(Object.fromEntries([...all].map(([id, { prints, ...kept }]) => [id, { ...kept, prints: prints && [...prints] }]))), 'utf8');
      fs.renameSync(`${file}.tmp`, file);
    } catch (err) {
      debugLog('[Checks] Could not save a result:', err.message);
    }
  };
  return {
    load() {
      try {
        const saved = Object.entries<any>(JSON.parse(fs.readFileSync(file, 'utf8')) ?? {}).filter(([, kept]) => isKept(kept));
        all = new Map(saved.map(([id, { result, end, prints }]) => [id, afterRestart({ result, end, prints: prints && new Map(prints) })]));
      } catch (err) {
        if (err.code !== 'ENOENT') debugLog('[Checks] Could not read the last results:', err.message);
      }
      return new Map(all);
    },
    keep(chatId, kept) {
      if (kept) all.set(chatId, kept);
      else if (!all.delete(chatId)) return;
      write();
    }
  };
}
