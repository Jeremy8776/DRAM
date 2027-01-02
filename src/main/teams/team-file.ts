/**
 * The teams, in one small file, so that they are still there after a restart.
 *
 * Invariant: nothing starts by itself after a restart. What was going on waits for the user.
 */
import fs from 'fs';
import path from 'path';
import type { Team, TeamTask } from '../../shared/types/teams.js';

const CLOSED = 'DRAM closed while the agent was at it. Write in its chat to go on, or try again.';
const NO_PLAN = 'DRAM closed before the plan was there. Ask the lead again in its chat, or write the tasks yourself.';
const PHASES = ['planning', 'draft', 'running', 'paused', 'reviewing', 'done'];
const STATES = ['waiting', 'working', 'joining', 'stuck', 'done'];

const areTexts = (...values: unknown[]) => values.every((value) => typeof value === 'string');
const isList = (value: unknown) => Array.isArray(value) && areTexts(...value);

/** Files of an older DRAM do not have these. */
const withNew = (team: any) => (Array.isArray(team?.tasks) ? { ...team, isBrought: team.isBrought === true, tasks: team.tasks.map((task: any) => ({ ...task, isClash: task?.isClash === true, tries: isList(task?.tries) ? task.tries : [] })) } : team);

const isTask = (task: any): task is TeamTask => areTexts(task?.id, task?.title, task?.details, task?.engineId, task?.why, task?.summary) && isList(task.after) && STATES.includes(task.state)
  && (task.chatId === null || typeof task.chatId === 'string') && Number.isInteger(task.files);

const isTeam = (team: any): team is Team => areTexts(team?.id, team?.goal, team?.problem) && isList(team.workers) && Number.isInteger(team.limit) && PHASES.includes(team.phase)
  && typeof team.hasReview === 'boolean' && Array.isArray(team.tasks) && team.tasks.every(isTask);

function afterRestart(team: Team): Team {
  const tasks = team.tasks.map((task): TeamTask => (task.state === 'working' ? { ...task, state: 'stuck', why: CLOSED, endedAt: null } : task));
  if (team.phase === 'planning') return { ...team, tasks, phase: 'draft', problem: NO_PLAN };
  if (team.phase === 'running') return { ...team, tasks, phase: 'paused' };
  return { ...team, tasks, phase: team.phase === 'reviewing' ? 'done' : team.phase };
}

export interface TeamFile {
  load(): Team[];
  save(teams: Team[]): void;
}

export function createTeamFile(file: string, debugLog: (...args: any[]) => void): TeamFile {
  return {
    load() {
      try {
        const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
        return Array.isArray(saved) ? saved.map(withNew).filter(isTeam).map(afterRestart) : [];
      } catch (err) {
        if (err.code !== 'ENOENT') debugLog('[Teams] Could not read the teams:', err.message);
        return [];
      }
    },
    save(teams) {
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(`${file}.tmp`, JSON.stringify(teams, null, 2), 'utf8');
        fs.renameSync(`${file}.tmp`, file);
      } catch (err) {
        debugLog('[Teams] Could not save the teams:', err.message);
      }
    }
  };
}
