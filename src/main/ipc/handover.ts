/** DRAM IPC - Handing the work of a chat to a new one. */
import { HANDOVER_KINDS } from '../../shared/types/handover.js';
import type { HandoverKind } from '../../shared/types/handover.js';
import type { Handovers } from '../handover/handover.js';
import { validateString } from '../ipc-validation.js';

const MAX_ID = 200;

function readKind(value: unknown): HandoverKind {
  const kind = HANDOVER_KINDS.find((each) => each === value);
  if (!kind) throw new Error('Invalid kind of hand-over');
  return kind;
}

export function registerHandoverHandlers(ipc, handovers: Handovers) {
  ipc.handle('handover:build', async (_event, chatId, kind) => handovers.build(validateString(chatId, MAX_ID), readKind(kind)));
  ipc.handle('handover:start', async (_event, chatId, kind, engineId, options) => handovers.start(validateString(chatId, MAX_ID), readKind(kind), validateString(engineId, MAX_ID), {
    inNewWorktree: options?.inNewWorktree === true, withImages: options?.withImages === true, withCheck: options?.withCheck === true
  }));
}
