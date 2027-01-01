/** Work that moves from one chat to a new one, with the same agent or another. */

/**
 * - `continue`: the new agent goes on where the first one stopped.
 * - `fresh`: it gets the task and the changes, and nothing that the first agent said.
 * - `review`: it looks for mistakes, and DRAM refuses every edit that it asks for.
 */
export type HandoverKind = 'continue' | 'fresh' | 'review';
export const HANDOVER_KINDS: HandoverKind[] = ['continue', 'fresh', 'review'];

export interface HandoverOptions {
  /** In a separate copy of the project. */
  inNewWorktree: boolean;
  withImages: boolean;
  /** The "Done when" check of the first chat is on in the new one too. Never for a review. */
  withCheck: boolean;
}

/** Where a chat came from. */
export interface ChatOrigin {
  /** That chat may be deleted by now. */
  chatId: string;
  kind: HandoverKind;
}

/** What the new agent is told. The user sees it, and can change it, before it is sent. */
export interface Brief {
  text: string;
  /** In words for the user, one thing each. */
  leftOut: string[];
  /** Images that the user sent before, as data URLs, the oldest first. They go along unless the user says no. */
  images: string[];
}
