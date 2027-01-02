/**
 * What DRAM tells an agent in each chat besides the user's messages: the rules that the user set for every agent, the
 * list of their skills, and their memory.
 * An agent that takes instructions of its own gets it there. Any other one gets it below the first message.
 *
 * Invariant: the user never sees it as their own words. `withoutBrief` takes it out of a chat that an agent sends again.
 */
import type { Memory } from './memory.js';
import type { Rules } from './rules.js';
import type { Skills } from './skills.js';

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

/** A skill is a file, so the list is of no use to a model that cannot read one. */
export type GetBrief = (reader: { readsFiles: boolean }) => Promise<Brief>;

export const createBrief = ({ rules, skills, memory }: { rules: Pick<Rules, 'read'>; skills: Pick<Skills, 'tell'>; memory: Pick<Memory, 'tell'> }): GetBrief => async ({ readsFiles }) => {
  const { text, mistake } = await rules.read();
  const list = readsFiles ? await skills.tell() : { text: '', remark: null };
  const kept = await memory.tell();
  const rulesText = text && `The user set these rules for every agent. Follow them in this whole chat. Where the rules of a project say something else, the project comes first.\n\n${text}`;
  return {
    text: [rulesText, list.text, kept.text].filter(Boolean).join('\n\n'),
    remarks: [mistake, list.remark, kept.remark].filter((remark) => remark !== null)
  };
};

export const belowMessage = (brief: string): string => `\n\n${OPEN}\n${brief}\n${CLOSE}`;
export const withoutBrief = (message: string): string => message.replace(AT_END, '');
export const isCommand = (message: string): boolean => COMMAND.test(message);
