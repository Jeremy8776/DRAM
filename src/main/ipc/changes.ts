/** DRAM IPC - What each turn changed in the chat's folder, and undoing it. */
import type { TurnRecorder } from '../checkpoints/turn-recorder.js';
import { validateString } from '../ipc-validation.js';

const MAX_ID = 200;
const MAX_PATH = 4_000;
const MAX_PATHS = 20_000;

function readPaths(value: unknown): string[] | null {
  if (value === null) return null;
  if (!Array.isArray(value) || value.length > MAX_PATHS) throw new Error('Invalid list of files');
  return value.map((each) => validateString(each, MAX_PATH));
}

function readOverwrite(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).map(([file, seen]) => [validateString(file, MAX_PATH), validateString(seen, MAX_ID)]));
}

export function registerChangesHandlers(ipc, recorder: TurnRecorder) {
  const ids = (chatId: unknown, turnId: unknown): [string, string] => [validateString(chatId, MAX_ID), validateString(turnId, MAX_ID)];

  ipc.handle('changes:list', async (_event, chatId) => recorder.list(validateString(chatId, MAX_ID)));
  ipc.handle('changes:show', async (_event, chatId, turnId) => recorder.show(...ids(chatId, turnId)));
  ipc.handle('changes:lines', async (_event, chatId, turnId, file) => recorder.lines(...ids(chatId, turnId), validateString(file, MAX_PATH)));
  ipc.handle('changes:undo', async (_event, chatId, turnId, paths, overwrite) => recorder.undo(...ids(chatId, turnId), readPaths(paths), readOverwrite(overwrite)));
  ipc.handle('changes:redo', async (_event, chatId, turnId) => recorder.redo(...ids(chatId, turnId)));
  ipc.handle('changes:movePart', async (_event, chatId, turnId, file, part, isBack, seen) => {
    if (!Number.isSafeInteger(part) || part < 0) throw new Error('Invalid part');
    return recorder.movePart(...ids(chatId, turnId), validateString(file, MAX_PATH), part, isBack === true, validateString(seen, MAX_ID));
  });
  ipc.handle('changes:keep', async (_event, chatId, turnId, paths, isKept) => recorder.keep(...ids(chatId, turnId), readPaths(paths), isKept === true));
  ipc.handle('changes:takeCut', async () => recorder.takeCut());
  ipc.handle('changes:size', async () => recorder.size());
  ipc.handle('changes:deleteAll', async () => recorder.deleteAll());
}
