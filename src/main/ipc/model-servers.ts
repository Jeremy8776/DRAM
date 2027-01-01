/** DRAM IPC - The plain model servers in Settings. A key comes in, and never goes back. */
import type { ModelServerForm } from '../../shared/types/model-servers.js';
import type { ModelServerLibrary } from '../engine/backends/model-server-library.js';
import { validateString } from '../ipc-validation.js';

const CONTROL = /\p{Cc}/u;

function readLine(value: unknown, what: string, max: number): string {
  const text = validateString(value, max).trim();
  if (CONTROL.test(text)) throw new Error(`The ${what} must be one line of plain text.`);
  return text;
}

const readId = (value: unknown): string => validateString(value, 100);

function readForm(form: any): ModelServerForm {
  return {
    id: form?.id === null ? null : readId(form?.id),
    name: readLine(form.name, 'name', 80),
    address: readLine(form.address, 'address', 1000),
    key: readLine(form.key, 'key', 2000),
    keepsKey: form.keepsKey === true
  };
}

export function registerModelServerHandlers(ipc, library: ModelServerLibrary) {
  ipc.handle('modelServers:list', () => library.list());
  ipc.handle('modelServers:look', async (_event, form) => library.look(readForm(form)));
  ipc.handle('modelServers:save', async (_event, model) => library.save(validateString(model, 500)));
  ipc.handle('modelServers:remove', async (_event, id) => library.remove(readId(id)));
}
