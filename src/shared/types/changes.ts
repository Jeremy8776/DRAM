/** What a turn changed in the chat's folder, and what can still be undone. */

/** In place of the id of a turn: all turns of the chat as one change. */
export const ALL_TURNS = '*';

/** Sent once after each turn that was recorded, or that could not be. */
export interface TurnNews {
  chatId: string;
  /** The turn. It is the run id of the reply. */
  id: string;
  files: number;
  /** Why DRAM has no copies of this turn. Then it cannot be undone. */
  problem?: string;
}

/** Sent when the agent has to wait for a copy of the folder that takes long, and again when the wait is over. */
export interface CopyNews {
  chatId: string;
  /** The turn that waits. */
  id: string;
  isCopying: boolean;
}

/** Kept with a reply, so that its changes can be opened again. */
export type ReplyChanges = Omit<TurnNews, 'chatId'>;

export interface TurnSummary {
  id: string;
  /** When it ended. */
  at: number;
  files: number;
}

/**
 * How the file is now: as the turn left it, as it was before the turn, with only some parts undone, changed after the
 * turn, or out of reach.
 */
export type FileState = 'as-left' | 'undone' | 'partly' | 'later' | 'blocked';

/** The same for one run of changed lines. */
export type PartState = 'as-left' | 'undone' | 'later';

export interface ChangedFile {
  /** Inside the folder, with `/`. */
  path: string;
  kind: 'added' | 'deleted' | 'changed';
  /** Lines. Null for a file that is not text. */
  added: number | null;
  removed: number | null;
  state: FileState;
  /** Why it is out of reach. */
  why?: string;
  /** Names the later content that the user sees now. Only that content may be overwritten. */
  seen?: string;
  /** The user looked at this change. */
  isKept?: boolean;
}

export interface TurnChanges extends Omit<TurnSummary, 'files'> {
  files: ChangedFile[];
  /** What changed here is not known: other git projects, links to other folders, and files that are too large. */
  notCopied: string[];
  /** Another chat worked in this folder at the same time. */
  isMixed: boolean;
  /** The work went on after the turn, so that the user's own edits since then are in it too. */
  isLate: boolean;
  /** DRAM closed during the turn. All that changed until it started again is in it. */
  isCut: boolean;
  /** How many files the last undo changed. */
  canPutBack: number;
}

export interface DiffLine {
  type: 'same' | 'added' | 'removed' | 'gap';
  text: string;
  /** The line's number in the old file, and in the new one. */
  before?: number;
  after?: number;
  /** Which part of the change it is in, counted from 0. Only for a line that was added or removed. */
  part?: number;
}

export interface FileLines {
  lines: DiffLine[];
  isCut: boolean;
  /** The words are the same, and only the ends of the lines are not. */
  isOnlyLineEnds: boolean;
  /** The state of each part. Only when there is more than one, and each can be undone apart. */
  parts?: PartState[];
  /** Names the content that `parts` is about. */
  seen?: string;
}

export interface UndoResult {
  done: string[];
  left: { path: string; why: string }[];
}

export interface ChangesOverview {
  /** The newest first. */
  turns: TurnSummary[];
  /** Why no copies are made for this chat, or null. */
  problem: string | null;
}
