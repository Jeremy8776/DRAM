/** DRAM IPC - Separate copies of a project. Chats get and leave one in `chats.ts`. */
import { shell } from 'electron';
import { validateString } from '../ipc-validation.js';
import type { Teams } from '../teams/teams.js';
import type { Worktrees } from '../worktrees/worktrees.js';

const MAX_ID = 200;
const MAX_PATH = 4_000;

export function registerWorktreeHandlers(ipc, worktrees: Worktrees, teams: Pick<Teams, 'noteBrought'>) {
  ipc.handle('worktrees:list', async () => worktrees.list());
  ipc.handle('worktrees:look', async (_event, id) => worktrees.look(validateString(id, MAX_ID)));
  ipc.handle('worktrees:lines', async (_event, id, file) => worktrees.lines(validateString(id, MAX_ID), validateString(file, MAX_PATH)));
  ipc.handle('worktrees:bringBack', async (_event, id, seen) => {
    const result = await worktrees.bringBack(validateString(id, MAX_ID), validateString(seen, MAX_ID));
    if (result.left.length === 0) teams.noteBrought(id);
    return result;
  });
  ipc.handle('worktrees:remove', async (_event, id, seen) => worktrees.remove(validateString(id, MAX_ID), validateString(seen, MAX_ID)));
  ipc.handle('worktrees:open', async (_event, id) => {
    const problem = await shell.openPath(worktrees.rootOf(validateString(id, MAX_ID)));
    if (problem) throw new Error(problem);
  });
}
