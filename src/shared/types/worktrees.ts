/** A separate copy of a project for a chat. In code it is a worktree, because "copies" are what undoes a turn. */
import type { ChangedFile } from './changes.js';

/** Kept with a chat that works in one. */
export interface ChatWorktree {
  id: string;
  /** Where the chat would work without it: the folder in the project. */
  folder: string;
}

export interface WorktreeSummary {
  id: string;
  /** The folder that it was made from. */
  project: string;
  /** Where the copy is. */
  root: string;
  createdAt: number;
  /** The titles of the chats that work there. */
  chats: string[];
}

/** What is in the copy and not in the project. */
export interface WorktreeWork {
  id: string;
  project: string;
  /**
   * What changed in the copy. `undone` means that the project still has the file as it was, `as-left` that it has the
   * change already, and `later` that the file changed there too.
   */
  files: ChangedFile[];
  /** Commits that no branch holds. They go when the copy goes. */
  commits: number;
  /** Files that changed, but that DRAM cannot bring back: very large ones, and other git projects. */
  outOfReach: string[];
  /** True when something would be lost with the copy. */
  hasWork: boolean;
  /** Other chats work there too. */
  isShared: boolean;
  /** Names exactly this state. Only this state may be brought back or deleted. */
  seen: string;
}
