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
  /** DRAM closed during it, so it ends where DRAM started again. */
  isCut?: boolean;
  /** The newest last. */
  undos: UndoRecord[];
  /** Of all turns until this one as a whole. */
  allUndos?: UndoRecord[];
  /** The files whose change the user looked at, with the content that the turn left there. */
  kept?: Record<string, string>;
}

/** A turn that has begun. On disk, so that it can still be recorded when DRAM closes before it ends. */
export type OpenTurn = Pick<TurnRecord, 'id' | 'chatId' | 'before' | 'isMixed' | 'isLate'>;

const openFileOf = (place: string) => path.join(place, 'open-turns.json');

/** An unreadable file is the same as none. */
export async function readOpenTurns(place: string): Promise<{ folder: string; turns: OpenTurn[] } | null> {
  try {
    const { folder, turns } = JSON.parse(await fs.readFile(openFileOf(place), 'utf8'));
    const good = turns.filter((turn: any) => typeof turn?.id === 'string' && typeof turn.chatId === 'string' && typeof turn.before?.tree === 'string' && Array.isArray(turn.before.notCopied));
    return typeof folder === 'string' && good.length > 0 ? { folder, turns: good } : null;
  } catch {
    return null;
  }
}

/** None at all removes the file. */
export async function writeOpenTurns(place: string, folder: string, turns: OpenTurn[]): Promise<void> {
  if (turns.length === 0) return fs.rm(openFileOf(place), { force: true });
  const draft = `${openFileOf(place)}.tmp`;
  await fs.writeFile(draft, JSON.stringify({ folder, turns }), 'utf8');
  await fs.rename(draft, openFileOf(place));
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
export const treesOf = (turns: TurnRecord[]) => turns.flatMap(({ before, after, undos, allUndos = [] }) => [before.tree, after.tree, ...[...undos, ...allUndos].map(({ tree }) => tree)]);
