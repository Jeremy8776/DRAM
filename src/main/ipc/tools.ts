/**
 * DRAM IPC - The user's list of tool servers. A secret's value can come in with a form, and never goes back to the
 * interface. The list of saved secrets is in `keys.ts`.
 */
import type { ToolOverview, ToolServerForm, ToolValue } from '../../shared/types/tools.js';
import type { ToolServerFile } from '../brain/tool-server-file.js';
import type { ToolTests } from '../brain/tool-server-test.js';
import type { ToolServers } from '../brain/tool-servers.js';
import { validateArray, validateString } from '../ipc-validation.js';

const MAX_NAME = 200;
const MAX_TEXT = 10_000;
const MAX_ITEMS = 200;

export interface ToolDeps {
  /** Opens a file in the user's own editor. Gives the problem as text, or an empty text. */
  open(file: string): Promise<string>;
  servers: Pick<ToolServers, 'describe' | 'askAgain' | 'makeFile'>;
  list: Pick<ToolServerFile, 'form' | 'save' | 'turn' | 'remove'>;
  tests: Pick<ToolTests, 'run' | 'stop' | 'stopAll'>;
  canKeepSecrets(): boolean;
}

function readValue(value: any): ToolValue {
  if (!['plain', 'hidden', 'secret'].includes(value?.kind)) throw new Error('Invalid input: expected a kind of value');
  return { name: validateString(value.name, MAX_NAME).trim(), value: validateString(value.value, MAX_TEXT), kind: value.kind };
}

function readForm(form: any): ToolServerForm {
  if (!['local', 'http', 'sse'].includes(form?.transport)) throw new Error('Invalid input: expected a kind of server');
  return {
    was: form.was === null ? null : validateString(form.was, MAX_NAME),
    print: validateString(form.print, MAX_NAME),
    name: validateString(form.name, MAX_NAME).trim(),
    transport: form.transport,
    command: validateString(form.command, MAX_TEXT).trim(),
    args: validateArray(form.args, MAX_ITEMS).map((arg) => validateString(arg, MAX_TEXT)),
    url: validateString(form.url, MAX_TEXT).trim(),
    values: validateArray(form.values, MAX_ITEMS).map(readValue)
  };
}

export function registerToolHandlers(ipc, { open, servers, list, tests, canKeepSecrets }: ToolDeps) {
  ipc.handle('tools:list', async (): Promise<ToolOverview> => {
    const { file, mistake, servers: all } = await servers.describe();
    return { file, mistake, servers: all, canKeepSecrets: canKeepSecrets() };
  });

  ipc.handle('tools:askAgain', async (_event, name) => servers.askAgain(validateString(name, MAX_NAME)));

  ipc.handle('tools:form', async (_event, name) => list.form(validateString(name, MAX_NAME)));
  ipc.handle('tools:save', async (_event, form) => list.save(readForm(form)));
  ipc.handle('tools:turn', async (_event, name, isOn) => list.turn(validateString(name, MAX_NAME), isOn === true));
  ipc.handle('tools:remove', async (_event, name) => list.remove(validateString(name, MAX_NAME)));
  ipc.handle('tools:test', async (_event, name) => tests.run(validateString(name, MAX_NAME)));
  ipc.handle('tools:stopTest', async (_event, name) => tests.stop(validateString(name, MAX_NAME)));

  ipc.handle('tools:openFile', async () => {
    const problem = await open(await servers.makeFile());
    if (problem) throw new Error(problem);
  });
}
