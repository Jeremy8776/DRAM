/** Commands that the user writes, one file for each. */
export interface OwnCommand {
  title: string;
  /** More words to find it by. */
  words: string;
  /** Names of DRAM's commands, which run one after the other before the text is written. */
  run: string[];
  /** What goes in the message box. Nothing is sent. */
  text: string | null;
}

export interface OwnCommandEntry {
  /** The name of its file, without the ending. */
  id: string;
  /** The last good one. Null when the file never was good since DRAM started. */
  command: OwnCommand | null;
  /** What is wrong with the file now. */
  mistake: string | null;
}

export interface OwnCommandOverview {
  folder: string;
  /** False in safe mode, which leaves the user's own files alone. */
  readsFolder: boolean;
  commands: OwnCommandEntry[];
}
