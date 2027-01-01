/** DRAM IPC - Comparing two agents. */
import type { Comparisons } from '../compare/comparisons.js';
import { validateString } from '../ipc-validation.js';

const MAX_ID = 200;

export function registerCompareHandlers(ipc, comparisons: Comparisons) {
  ipc.handle('compare:start', async (_event, chatId, left, right) => comparisons.start(
    validateString(chatId, MAX_ID), [validateString(left, MAX_ID), validateString(right, MAX_ID)]
  ));
}
