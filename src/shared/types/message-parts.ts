/** What a reply is made of, in the order it happened. */

/** Text the user reads. All text parts together are the message's `content`. */
export interface TextPart {
  type: 'text';
  text: string;
  /** The agent's own id for the message, when it gives one. */
  messageId?: string;
}

export interface ThoughtPart {
  type: 'thought';
  text: string;
  shortened?: true;
}

export type ToolStatus = 'pending' | 'running' | 'completed' | 'failed';

export interface FileLocation {
  path: string;
  /** Counted from 1. */
  line?: number;
}

export interface ToolPart {
  type: 'tool';
  /** The engine's id for the call, or one made by DRAM when there is none. */
  id: string;
  /** Short name to show. */
  name: string;
  status: ToolStatus;
  /** The agent's own description of this call. */
  title?: string;
  /** `read`, `edit`, `execute` and so on. */
  kind?: string;
  command?: string;
  url?: string;
  query?: string;
  locations?: FileLocation[];
  output?: string;
  /** Something above was too long to keep in full. */
  shortened?: true;
}

/** One file change, as the agent reported it. It follows the tool call that made it. */
export interface DiffPart {
  type: 'diff';
  toolId: string;
  path: string;
  /** Null for a new file. */
  oldText: string | null;
  newText: string;
  /** Lines that did not change were left out, and a very long change was cut. */
  shortened?: true;
}

export interface PlanEntry {
  content: string;
  status: string;
}

/** A list of steps, or a written plan. */
export interface PlanPart {
  type: 'plan';
  /** The agent's own id. Left out by an agent that has one list of steps and replaces it. */
  id?: string;
  /** Empty for a written plan. */
  entries: PlanEntry[];
  /** The written plan, as Markdown. Left out for a list of steps. */
  text?: string;
  /** The file that holds the written plan, as the agent says. DRAM does not open it. */
  path?: string;
  /** The agent took it back. */
  isWithdrawn?: true;
  shortened?: true;
}

/** The agent made its memory of older messages shorter. DRAM still has every message. */
export interface SummaryPart {
  type: 'summary';
  /** The agent's own id. Later news with the same id changes this part, wherever it is. */
  id: string;
  /** `in_progress`, `completed`, `failed`, `cancelled`, or a word that DRAM does not know. */
  status: string;
  /** What the agent kept, as Markdown. Empty when it does not say. */
  text: string;
  error?: string;
  shortened?: true;
}

export type MessagePart = TextPart | ThoughtPart | ToolPart | DiffPart | PlanPart | SummaryPart;

/** A part with an id, which can still change after its reply has ended. */
export type LastingPart = SummaryPart | (PlanPart & { id: string });

export type PartChange =
  /** Takes the place of the part with the same type and id, or is added. A plan with nothing in it goes away. */
  | { put: LastingPart }
  /** More text for a part that is there. */
  | { type: 'summary'; id: string; add: string };

/** What an agent's program tells the user beside the conversation. It is news of the moment, and no part of a reply. */
export interface Notice {
  /** Who says it. */
  from: string;
  /** `info`, `warning`, `error`, or a word that DRAM does not know. It is only a hint for how to show it. */
  severity: string;
  title: string;
  /** Empty when there is none. */
  description: string;
}

/** What is known about a tool call so far. A field that is left out did not change. */
export type ToolReport = Partial<Omit<ToolPart, 'type'>> & { diffs?: Omit<DiffPart, 'type' | 'toolId'>[] };
