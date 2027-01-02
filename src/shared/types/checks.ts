/** A command of the user's own that says when the work in a chat is done. DRAM runs it, not the agent. */

export interface DoneCheck {
  /** One line, as the user would type it in a terminal. */
  command: string;
  isOn: boolean;
  /** Files and folders, inside the chat's folder, that the agent must leave as they are. */
  protect: string[];
  /** How many times DRAM may send a failure back after one message of the user. */
  retries: number;
  /** How long the command may run. */
  minutes: number;
}

export const MAX_RETRIES = 5;
export const USUAL_RETRIES = 2;
export const MAX_MINUTES = 240;
export const USUAL_MINUTES = 10;

/**
 * - `waiting`: the agent works on the user's message. The check may come after it.
 * - `running`: the command runs now.
 * - `sent`: it failed, and the agent works on that.
 * - `passed`, `failed`: how it ended. DRAM does nothing more by itself.
 * - `refused`: the command did not run, because a file changed that must not.
 */
export type CheckPhase = 'waiting' | 'running' | 'sent' | 'passed' | 'failed' | 'refused';

export interface CheckResult {
  phase: CheckPhase;
  command: string;
  /** Which run this is, and how many there can be. */
  run: number;
  runs: number;
  /** The end of what the command printed, also while it runs. */
  output: string;
  /** Why it failed or did not run, and why DRAM goes no further. Can be empty. */
  why: string;
  /** The user can send this failure to the agent. */
  canSend: boolean;
}

export interface ChatCheck {
  chatId: string;
  check: DoneCheck | null;
  result: CheckResult | null;
}

/** A failure that goes to the agent as a normal message. */
export interface CheckMessage {
  chatId: string;
  runId: string;
  text: string;
}
