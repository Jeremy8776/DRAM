/** The list of turns that changed something in one folder, in a small file beside its copies. */
import fs from 'fs/promises';
import path from 'path';
import type { Copy } from './copy-store.js';
import type { PathChange } from './diff-text.js';

export interface UndoRecord {
  at: number;
  /** Keeps the content from before the undo. */
  tree: string;
  /** `before` is what was there when the user pressed undo, and `after` is what was put there. */
  files: PathChange[];
}

export interface TurnRecord {
  id: string;
  chatId: string;
  at: number;
  before: Copy;
  after: Copy;
  files: number;
  isMixed: boolean;
  isLate: boolean;
  /** The newest last. */
  undos: UndoRecord[];
}

const fileOf = (place: string) => path.join(place, 'turns.json');

/** An unreadable list is the same as none: without it, the copies cannot be used. */
export async function readTurns(place: string): Promise<TurnRecord[]> {
  try {
    const { turns } = JSON.parse(await fs.readFile(fileOf(place), 'utf8'));
    return turns.filter((turn: any) => typeof turn?.id === 'string' && typeof turn.chatId === 'string' && Number.isFinite(turn.at)
      && typeof turn.before?.tree === 'string' && typeof turn.after?.tree === 'string' && Array.isArray(turn.undos));
  } catch {
    return [];
  }
}

export async function writeTurns(place: string, folder: string, turns: TurnRecord[]): Promise<void> {
  const draft = `${fileOf(place)}.tmp`;
  await fs.writeFile(draft, JSON.stringify({ folder, turns }), 'utf8');
  await fs.rename(draft, fileOf(place));
}

/** Everything that these turns need to be shown and undone. */
export const treesOf = (turns: TurnRecord[]) => turns.flatMap(({ before, after, undos }) => [before.tree, after.tree, ...undos.map(({ tree }) => tree)]);
