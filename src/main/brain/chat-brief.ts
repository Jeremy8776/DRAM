/**
 * What DRAM tells an agent in each chat besides the user's messages: the rules that the user set for every agent.
 * An agent that takes instructions of its own gets it there. Any other one gets it below the first message.
 *
 * Invariant: the user never sees it as their own words. `withoutBrief` takes it out of a chat that an agent sends again.
 */
import type { Rules } from './rules.js';

const OPEN = '<from-dram>';
const CLOSE = '</from-dram>';
/** At the end only, and up to the last mark, so a rule that has the mark in it is taken out as a whole. */
const AT_END = new RegExp(`\\s*${OPEN}[\\s\\S]*${CLOSE}\\s*$`);
/** Such a message is for the agent's program, and what stands below it would count as part of the command. */
const COMMAND = /^\s*\/[\w:.-]+(\s|$)/;

export interface Brief {
  /** Empty when there is nothing to tell. */
  text: string;
  /** For the user: what was left out, and why. */
  remarks: string[];
}

export type GetBrief = () => Promise<Brief>;

export const NO_BRIEF: GetBrief = async () => ({ text: '', remarks: [] });

export const createBrief = (rules: Pick<Rules, 'read'>): GetBrief => async () => {
  const { text, mistake } = await rules.read();
  return {
    text: text && `The user set these rules for every agent. Follow them in this whole chat. Where the rules of a project say something else, the project comes first.\n\n${text}`,
    remarks: mistake ? [mistake] : []
  };
};

export const belowMessage = (brief: string): string => `\n\n${OPEN}\n${brief}\n${CLOSE}`;
export const withoutBrief = (message: string): string => message.replace(AT_END, '');
export const isCommand = (message: string): boolean => COMMAND.test(message);
