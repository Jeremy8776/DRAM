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

/** What one agent said to another. Nobody said it to the user, and the user did not say it. */
export interface MailPart {
  type: 'mail';
  id: string;
  /** Seen from the agent whose record this is in. */
  way: 'to' | 'from';
  /** The other agent, as it was called then. Empty when that is not known. */
  who: string;
  text: string;
  shortened?: true;
}

/** An agent that the chat's agent, or another subagent, gave work to. */
export interface AgentPart {
  type: 'agent';
  id: string;
  /** The subagent that started it. Left out when the chat's own agent did. */
  parent?: string;
  /** Empty when nobody named it. */
  title: string;
  description?: string;
  /**
   * `running`, `requires_action`, `idle` or `unknown`. Another word comes from a newer agent, and an empty one means
   * that the agent said nothing that still counts.
   */
  state: string;
  /** Why it is idle, as the protocol calls it. */
  stopReason?: string;
  error?: string;
  /** DRAM may ask for its work to be stopped. */
  canStop?: true;
  /** Where it works, when that is not the folder of the chat. */
  folder?: string;
  /** What it said and did. It has no `agent` in it: a subagent of a subagent is beside it, with `parent`. */
  parts: MessagePart[];
  /** The start of its work was left out. */
  shortened?: true;
}

export type MessagePart = TextPart | ThoughtPart | ToolPart | DiffPart | PlanPart | SummaryPart | MailPart | AgentPart;

/** A part with an id, which can still change after its reply has ended. */
export type LastingPart = SummaryPart | (PlanPart & { id: string }) | MailPart | AgentPart;
/** A lasting part that has a row of its own in the chat. */
export type RowPart = Exclude<LastingPart, MailPart>;

/** One more piece of what an agent says or does. */
export type PartNews =
  | { text: string; messageId?: string | null }
  | { thought: string }
  | { tool: ToolReport }
  | { entries: PlanEntry[] }
  | { change: PartChange };

export type PartChange =
  /**
   * Takes the place of the part with the same type and id, or is added. A plan with nothing in it goes away, and a
   * subagent keeps what it said and did.
   */
  | { put: LastingPart }
  /** More text for a part that is there. */
  | { type: 'summary' | 'mail'; id: string; add: string }
  /** A subagent that is there said or did something. */
  | { type: 'agent'; id: string; news: PartNews };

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
