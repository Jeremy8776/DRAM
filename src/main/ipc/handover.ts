/** DRAM IPC - Handing the work of a chat to a new one. */
import { HANDOVER_KINDS } from '../../shared/types/handover.js';
import type { HandoverKind } from '../../shared/types/handover.js';
import type { Handovers } from '../handover/handover.js';
import { validateString } from '../ipc-validation.js';

const MAX_ID = 200;
const MAX_REQUEST = 1_000_000;

function readKind(value: unknown): HandoverKind {
  const kind = HANDOVER_KINDS.find((each) => each === value);
  if (!kind) throw new Error('Invalid kind of hand-over');
  return kind;
}

function readAt(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Number.isInteger(value) || (value as number) < 0) throw new Error('Invalid point of the chat');
  return value as number;
}

export function registerHandoverHandlers(ipc, handovers: Handovers) {
  ipc.handle('handover:build', async (_event, chatId, kind, at) => handovers.build(validateString(chatId, MAX_ID), readKind(kind), readAt(at)));
  ipc.handle('handover:tree', async (_event, chatId) => handovers.tree(validateString(chatId, MAX_ID)));
  ipc.handle('handover:start', async (_event, chatId, kind, engineId, options) => handovers.start(validateString(chatId, MAX_ID), readKind(kind), validateString(engineId, MAX_ID), {
    inNewWorktree: options?.inNewWorktree === true, withImages: options?.withImages === true, withCheck: options?.withCheck === true,
    at: readAt(options?.at), request: typeof options?.request === 'string' ? options.request.slice(0, MAX_REQUEST) : ''
  }));
}
