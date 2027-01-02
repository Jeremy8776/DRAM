/** What DRAM knows of each separate copy: one small file beside its store. */
import { readdirSync, readFileSync } from 'fs';
import fs from 'fs/promises';
import path from 'path';

const FILE = 'worktree.json';

export interface WorktreeRecord {
  id: string;
  /** False until every file is there. */
  isReady: boolean;
  /** The top folder of the project. */
  project: string;
  /** Where git keeps the project's history. */
  history: string;
  /** Where the copy is. */
  root: string;
  /** The commit that it started from. */
  commit: string;
  /** What it held at the start, or when its changes were last brought back. A name in DRAM's own store. */
  tree: string;
  /** Files that the store does not hold, each with a mark that changes when the file does. */
  outside: Record<string, string>;
  createdAt: number;
}

const isRecord = (value: any): value is WorktreeRecord => ['id', 'project', 'history', 'root', 'commit', 'tree'].every((key) => typeof value?.[key] === 'string')
  && typeof value.outside === 'object' && value.outside !== null && Number.isFinite(value.createdAt);

export function readRecords(place: string, isReady = true): WorktreeRecord[] {
  let names: string[];
  try {
    names = readdirSync(place);
  } catch {
    return [];
  }
  return names.flatMap((name) => {
    try {
      const record = JSON.parse(readFileSync(path.join(place, name, FILE), 'utf8'));
      return isRecord(record) && record.id === name && record.isReady === isReady ? [record] : [];
    } catch {
      return [];
    }
  });
}

/** Replaces the file as a whole, so that a crash leaves the last good one. */
export async function writeRecord(place: string, record: WorktreeRecord): Promise<void> {
  const file = path.join(place, record.id, FILE);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(`${file}.tmp`, JSON.stringify(record, null, 2), 'utf8');
  await fs.rename(`${file}.tmp`, file);
}

export const deleteRecord = (place: string, id: string) => fs.rm(path.join(place, id), { recursive: true, force: true, maxRetries: 5 });
