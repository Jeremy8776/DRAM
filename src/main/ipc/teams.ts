/** DRAM IPC - Teams of agents. */
import { MAX_GOAL, MAX_TASK_DETAILS, MAX_TASK_TITLE, MAX_TASKS } from '../../shared/types/teams.js';
import type { PlannedTask } from '../../shared/types/teams.js';
import { validateString } from '../ipc-validation.js';
import type { Teams } from '../teams/teams.js';

const MAX_ID = 200;
const MAX_WORKERS = 50;
const MAX_PATH = 4_000;

const id = (value: unknown): string => validateString(value, MAX_ID);

function ids(value: unknown, max: number): string[] {
  if (!Array.isArray(value) || value.length > max) throw new Error('This is not a list that DRAM can use.');
  return value.map(id);
}

function readTasks(value: unknown): PlannedTask[] {
  if (!Array.isArray(value) || value.length > MAX_TASKS) throw new Error(`A team can have ${MAX_TASKS} tasks at most.`);
  return value.map((task) => ({
    id: id(task?.id), title: String(task?.title ?? '').slice(0, MAX_TASK_TITLE), details: String(task?.details ?? '').slice(0, MAX_TASK_DETAILS), engineId: id(task?.engineId), after: ids(task?.after, MAX_TASKS)
  }));
}

export function registerTeamHandlers(ipc, teams: Teams) {
  ipc.handle('teams:list', async () => teams.list());
  ipc.handle('teams:start', async (_event, request) => teams.start({
    chatId: id(request?.chatId), folder: request?.folder ? validateString(request.folder, MAX_PATH) : null, goal: validateString(request?.goal, MAX_GOAL), leadId: id(request?.leadId), workers: ids(request?.workers, MAX_WORKERS),
    limit: Number(request?.limit), hasReview: request?.hasReview === true, isPlanned: request?.isPlanned === true
  }));
  ipc.handle('teams:run', async (_event, teamId, tasks) => teams.run(id(teamId), readTasks(tasks)));
  ipc.handle('teams:pause', async (_event, teamId) => teams.pause(id(teamId)));
  ipc.handle('teams:goOn', async (_event, teamId) => teams.goOn(id(teamId)));
  ipc.handle('teams:tryAgain', async (_event, teamId, taskId, engineId) => teams.tryAgain(id(teamId), id(taskId), id(engineId)));
  ipc.handle('teams:accept', async (_event, teamId, taskId) => teams.accept(id(teamId), id(taskId)));
}
