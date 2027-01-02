/** Several agents that work on one goal: a lead makes a plan, the user approves it, and DRAM hands out the tasks. */

export const MAX_TASKS = 12;
export const MAX_AT_ONCE = 6;
export const USUAL_AT_ONCE = 3;
export const MAX_TASK_TITLE = 120;
export const MAX_TASK_DETAILS = 6_000;
export const MAX_GOAL = 20_000;

/** One task as the lead or the user wrote it. */
export interface PlannedTask {
  /** Short, and only inside this plan. */
  id: string;
  title: string;
  /** What the agent is told. */
  details: string;
  engineId: string;
  /** The tasks that must be done before this one starts. */
  after: string[];
}

/**
 * - `waiting`: for an earlier task, or for a free agent.
 * - `working`: an agent is at it, or its check runs.
 * - `joining`: it is done, and its changes go into the team's copy next.
 * - `stuck`: it goes on only when the user does something. `why` says what happened.
 * - `done`: its changes are in the team's copy.
 */
export type TaskState = 'waiting' | 'working' | 'joining' | 'stuck' | 'done';

export interface TeamTask extends PlannedTask {
  state: TaskState;
  /** The chat in which it is done. A new try gets a new one. */
  chatId: string | null;
  /** The chats of earlier tries, oldest first. */
  tries: string[];
  /** Why it is stuck. Empty in the other states. */
  why: string;
  /** Stuck because another task changed the same lines. Only a new try can mend that. */
  isClash: boolean;
  /** What the agent said at its end, in short. */
  summary: string;
  /** How many files it changed. */
  files: number;
  startedAt: number | null;
  endedAt: number | null;
  /** What all its turns used. Null when the agent did not say. */
  tokens: number | null;
}

/**
 * - `planning`: the lead writes the plan.
 * - `draft`: the user reads and changes the plan. Nothing has started.
 * - `running`: tasks start by themselves.
 * - `paused`: what works goes on, and nothing new starts.
 * - `reviewing`: all tasks are done, and the lead looks at the whole.
 * - `done`: the work waits in the team's copy until the user brings it back.
 */
export type TeamPhase = 'planning' | 'draft' | 'running' | 'paused' | 'reviewing' | 'done';

export interface Team {
  /** The chat of the lead. Its folder is the team's copy, in which the work comes together. */
  id: string;
  goal: string;
  /** The agents that may get a task. */
  workers: string[];
  /** How many may work at the same time. */
  limit: number;
  /** The lead looks at the whole at the end. */
  hasReview: boolean;
  phase: TeamPhase;
  tasks: TeamTask[];
  /** All of the work is in the user's project. */
  isBrought: boolean;
  /** Something about the team as a whole that the user should read, or empty. */
  problem: string;
}

export interface TeamRequest {
  /** The chat in which the user is. It gives the project and the check. */
  chatId: string;
  /** The project. Null for the folder of that chat. */
  folder: string | null;
  goal: string;
  leadId: string;
  workers: string[];
  limit: number;
  hasReview: boolean;
  /** False when the user writes the tasks. */
  isPlanned: boolean;
}

export interface StartedTeam {
  id: string;
  /** What did not come along, or null. */
  problem: string | null;
}

/** DRAM sends this in the chat of a lead or of a worker. */
export interface TeamMessage {
  chatId: string;
  runId: string;
  text: string;
  /** The chat shows this at first, and the rest on a press. */
  asked: string;
}
