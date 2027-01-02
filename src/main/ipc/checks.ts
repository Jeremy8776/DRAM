/** DRAM IPC - The "Done when" check of each chat. */
import { readCheck } from '../checks/check-words.js';
import type { DoneChecks } from '../checks/done-check.js';
import { validateString } from '../ipc-validation.js';

export function registerCheckHandlers(ipc, checks: DoneChecks, hasChat: (id: string) => boolean) {
  const find = (id: unknown): string => {
    const chatId = validateString(id, 100);
    if (!hasChat(chatId)) throw new Error('DRAM does not have this chat.');
    return chatId;
  };

  ipc.handle('checks:list', async () => checks.list());
  ipc.handle('checks:set', async (_event, chatId, check) => checks.set(find(chatId), readCheck(check)));
  ipc.handle('checks:run', async (_event, chatId) => checks.runNow(find(chatId)));
  ipc.handle('checks:send', async (_event, chatId) => checks.sendNow(find(chatId)));
  ipc.handle('checks:stop', async (_event, chatId) => checks.stop(validateString(chatId, 100)));
}
