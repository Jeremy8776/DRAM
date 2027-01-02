/** Work that moves from one chat to a new one, with the same agent or another. */

/**
 * - `continue`: the new agent goes on where the first one stopped.
 * - `fresh`: it gets the task and the changes, and nothing that the first agent said.
 * - `review`: it looks for mistakes, and DRAM refuses every edit that it asks for.
 * - `branch`: the user went back to an earlier point of the chat, and asks something else from there.
 */
export type HandoverKind = 'continue' | 'fresh' | 'review' | 'branch';
export const HANDOVER_KINDS: HandoverKind[] = ['continue', 'fresh', 'review', 'branch'];

export interface HandoverOptions {
  /** In a separate copy of the project. */
  inNewWorktree: boolean;
  withImages: boolean;
  /** The "Done when" check of the first chat is on in the new one too. Never for a review. */
  withCheck: boolean;
  /** How many turns of the first chat the new one goes on from. All of them when it is left out. Always there for a branch. */
  at?: number;
  /** What the user asks in a branch. The new chat is named after it. */
  request?: string;
}

/** Where a chat came from. */
export interface ChatOrigin {
  /** That chat may be deleted by now. */
  chatId: string;
  kind: HandoverKind;
  /** How many turns of that chat belong to this one. Missing in chats from before 02/01/2027, and then it is all of them. */
  at?: number;
}

/** What the new agent is told. The user sees it, and can change it, before it is sent. */
export interface Brief {
  text: string;
  /** In words for the user, one thing each. */
  leftOut: string[];
  /** Images that the user sent before, as data URLs, the oldest first. They go along unless the user says no. */
  images: string[];
  /** Only for a branch: what the user asked at that point, to change and send again. Empty after the last turn. */
  request?: string;
}

/** One thing that the user asked, in the tree of chats. */
export interface TreeTurn {
  /** Its first words. */
  words: string;
  /** How many images went with it. */
  images: number;
  isAnswered: boolean;
}

/** A chat in the tree, with the chats that came from it. */
export interface TreeChat {
  id: string;
  title: string;
  /** Null when DRAM has no agent for it. */
  agentName: string | null;
  /** How it came from the chat above it. Null for the first one. */
  kind: HandoverKind | null;
  /** After how many turns of the chat above it. Null for the first one. */
  at: number | null;
  isInCopy: boolean;
  /** What was said in it cannot be read. */
  isUnreadable: boolean;
  turns: TreeTurn[];
  branches: TreeChat[];
}

export interface ChatTree {
  root: TreeChat;
  /** The first chat came from another one, which was deleted. */
  isStartGone: boolean;
}
