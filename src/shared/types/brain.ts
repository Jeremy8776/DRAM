/** What the user sets up once for every agent, as Settings shows it. Tool servers have `tools.ts`. */

export interface RulesOverview {
  file: string;
  /** How many characters every new chat gets. Zero when there are no rules. */
  size: number;
  /** Why no chat gets them, or null. */
  mistake: string | null;
  /** The engines that do not take them from DRAM. */
  others: string[];
}

/**
 * - `on`: every agent that can read files hears of it in a new chat.
 * - `off`: the user turned it off.
 * - `unusable`: `why` says what is wrong.
 */
export interface SkillEntry {
  /** DRAM's own name for where it is. */
  id: string;
  name: string;
  description: string;
  state: 'on' | 'off' | 'unusable';
  why: string | null;
}

/** Of a skill that an agent proposes: it can be saved, the user has exactly this one, or the name belongs to another one. */
export type ProposalState = 'new' | 'saved' | 'taken';

export interface SkillOverview {
  /** Where DRAM looks. The first one is the user's own folder for DRAM. */
  folders: string[];
  skills: SkillEntry[];
  /** Agents are told in new chats how to propose a skill. */
  canSuggest: boolean;
  /** How many are on, but do not fit in the list that an agent gets. */
  leftOut: number;
  /** The engines that do not take them from DRAM. */
  others: string[];
}

export interface MemoryOverview extends RulesOverview {
  /** Agents are told in new chats how to propose a line. */
  canSuggest: boolean;
}
