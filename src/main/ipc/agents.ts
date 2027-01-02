/**
 * DRAM IPC - The Agents window: lists agents, gets them, tests them and adds them.
 */
import type { AgentTarget } from '../../shared/types/agents.js';
import type { AgentLibrary } from '../engine/backends/agent-library.js';
import { validateString } from '../ipc-validation.js';

const MAX_ARGS = 50;
const CONTROL = /\p{Cc}/u;

function readLine(value: unknown, what: string, max: number): string {
  const text = validateString(value, max).trim();
  if (!text) throw new Error(`Give the agent a ${what}.`);
  if (CONTROL.test(text)) throw new Error(`The ${what} must be one line of plain text.`);
  return text;
}

function readTarget(target: any): AgentTarget {
  if (target?.offerId !== undefined) return { offerId: validateString(target.offerId, 100) };
  const args = target?.args;
  if (!Array.isArray(args) || args.length > MAX_ARGS) throw new Error(`An agent can have at most ${MAX_ARGS} arguments.`);
  for (const arg of args) if (CONTROL.test(validateString(arg, 2000))) throw new Error('Each argument must be one line of plain text.');
  return { name: readLine(target.name, 'name', 80), command: readLine(target.command, 'command', 1000), args };
}

export function registerAgentHandlers(ipc, library: AgentLibrary) {
  ipc.handle('agents:list', () => library.list());
  ipc.handle('agents:resolve', async (_event, target) => library.resolve(readTarget(target)));
  ipc.handle('agents:test', async (_event, target) => library.test(readTarget(target)));
  ipc.handle('agents:signIn', async (_event, engineId, wayId) => library.signIn(validateString(engineId, 100), validateString(wayId, 200)));
  ipc.handle('agents:add', () => library.add());
  ipc.handle('agents:downloadSize', async (_event, offerId) => library.downloadSize(validateString(offerId, 100)));
  ipc.handle('agents:install', async (_event, offerId) => library.install(validateString(offerId, 100)));
  ipc.handle('agents:stop', () => library.stop());
  ipc.handle('agents:remove', async (_event, engineId) => library.remove(validateString(engineId, 100)));
}
