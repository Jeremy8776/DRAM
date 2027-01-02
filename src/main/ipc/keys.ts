/**
 * DRAM IPC - The user's keys: the secrets of tool servers, and what agents get. A value can come in, from a form or a
 * question, and never goes back to the interface.
 */
import type { KeyOverview } from '../../shared/types/keys.js';
import type { AgentKeys } from '../brain/agent-keys.js';
import { isSecretName } from '../brain/tool-server-list.js';
import type { ToolServers } from '../brain/tool-servers.js';
import { validateString } from '../ipc-validation.js';

const MAX_NAME = 200;
const MAX_VALUE = 10_000;

export interface KeyDeps {
  secrets: {
    names(): string[];
    canKeep(): boolean;
    set(name: string, value: string): Promise<boolean>;
    /** Asks the user for a new value. False when they gave none. */
    replace(name: string): Promise<boolean>;
    forget(name: string): Promise<boolean>;
  };
  servers: Pick<ToolServers, 'describe'>;
  agentKeys: Pick<AgentKeys, 'holders' | 'give' | 'takeBack' | 'forgetKey'>;
  agents(): { id: string; name: string }[];
  others(): string[];
  /** Throws when the agent is at work. */
  restart(engineId: string): Promise<void>;
}

export function registerKeyHandlers(ipc, { secrets, servers, agentKeys, agents, others, restart }: KeyDeps) {
  const readName = (value: unknown): string => {
    const name = validateString(value, MAX_NAME).trim();
    if (!isSecretName(name)) throw new Error('The name of a key can have up to 64 letters, digits and _, and starts with a letter.');
    return name;
  };

  ipc.handle('keys:list', async (): Promise<KeyOverview> => {
    const { usedSecrets } = await servers.describe();
    const saved = secrets.names();
    const names = [...new Set([...Object.keys(usedSecrets), ...saved])].sort();
    return {
      keys: names.map((name) => ({ name, isSaved: saved.includes(name), usedBy: Object.hasOwn(usedSecrets, name) ? usedSecrets[name] : [], givenTo: agentKeys.holders(name) })),
      agents: agents(), others: others(), canKeep: secrets.canKeep()
    };
  });

  ipc.handle('keys:add', async (_event, name, value) => {
    const key = readName(name);
    const text = validateString(value, MAX_VALUE).trim();
    if (!text || /[\r\n\0]/.test(text)) throw new Error('A key is one line of text.');
    if (!secrets.canKeep()) throw new Error('This computer cannot encrypt now, so DRAM keeps no keys.');
    if (secrets.names().includes(key)) throw new Error(`There is a key with the name ${key} already. Press Replace beside it.`);
    if (!await secrets.set(key, text)) throw new Error('DRAM could not save the key.');
  });
  ipc.handle('keys:replace', async (_event, name) => secrets.replace(readName(name)));
  ipc.handle('keys:forget', async (_event, name) => {
    const key = readName(name);
    // First who gets it: if the second step fails, the key is there and nobody has it.
    await agentKeys.forgetKey(key);
    if (!await secrets.forget(key)) throw new Error('DRAM could not delete this key. It is still saved, but no agent gets it.');
  });
  ipc.handle('keys:give', async (_event, name, engineId, variable) => agentKeys.give(readName(name), validateString(engineId, MAX_NAME), validateString(variable, MAX_NAME).trim()));
  ipc.handle('keys:takeBack', async (_event, name, engineId, variable) => agentKeys.takeBack(readName(name), validateString(engineId, MAX_NAME), validateString(variable, MAX_NAME)));
  ipc.handle('keys:restart', async (_event, engineId) => restart(validateString(engineId, MAX_NAME)));
}
