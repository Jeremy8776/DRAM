/** DRAM IPC - The user's list of tool servers and the secrets in it. A secret's value never goes to the interface. */
import type { ToolOverview } from '../../shared/types/tools.js';
import { isSecretName } from '../brain/tool-server-list.js';
import type { ToolServers } from '../brain/tool-servers.js';
import { validateString } from '../ipc-validation.js';

const MAX_NAME = 200;

export interface ToolDeps {
  /** Opens a file in the user's own editor. Gives the problem as text, or an empty text. */
  open(file: string): Promise<string>;
  servers: Pick<ToolServers, 'describe' | 'askAgain' | 'makeFile'>;
  secrets: {
    names(): string[];
    canKeep(): boolean;
    /** Asks the user for a new value. False when they gave none. */
    replace(name: string): Promise<boolean>;
    forget(name: string): Promise<boolean>;
  };
}

export function registerToolHandlers(ipc, { open, servers, secrets }: ToolDeps) {
  const secretName = (value: unknown): string => {
    const name = validateString(value, MAX_NAME);
    if (!isSecretName(name)) throw new Error('This is not the name of a secret.');
    return name;
  };

  ipc.handle('tools:list', async (): Promise<ToolOverview> => {
    const { usedSecrets, ...list } = await servers.describe();
    const saved = secrets.names();
    const names = [...new Set([...Object.keys(usedSecrets), ...saved])].sort();
    return {
      ...list,
      secrets: names.map((name) => ({ name, isSaved: saved.includes(name), usedBy: Object.hasOwn(usedSecrets, name) ? usedSecrets[name] : [] })),
      canKeepSecrets: secrets.canKeep()
    };
  });

  ipc.handle('tools:askAgain', async (_event, name) => servers.askAgain(validateString(name, MAX_NAME)));

  ipc.handle('tools:openFile', async () => {
    const problem = await open(await servers.makeFile());
    if (problem) throw new Error(problem);
  });

  ipc.handle('tools:replaceSecret', async (_event, name) => secrets.replace(secretName(name)));

  ipc.handle('tools:forgetSecret', async (_event, name) => {
    if (!await secrets.forget(secretName(name))) throw new Error('DRAM could not delete this secret. It is still saved.');
  });
}
