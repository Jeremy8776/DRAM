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

export interface PlanPart {
  type: 'plan';
  entries: PlanEntry[];
}

export type MessagePart = TextPart | ThoughtPart | ToolPart | DiffPart | PlanPart;

/** What is known about a tool call so far. A field that is left out did not change. */
export type ToolReport = Partial<Omit<ToolPart, 'type'>> & { diffs?: Omit<DiffPart, 'type' | 'toolId'>[] };
