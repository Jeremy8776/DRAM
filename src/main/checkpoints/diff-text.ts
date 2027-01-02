/** Reads what git says about changes. Pure. */
import type { DiffLine, FileLines } from '../../shared/types/changes.js';

/** What a file holds: git's kind of file (`100644`, `100755` for a program, `120000` for a link) and the name of its content. */
export interface Entry {
  mode: string;
  oid: string;
}

/** Null where there is no file. */
export interface PathChange {
  path: string;
  before: Entry | null;
  after: Entry | null;
}

export interface CountedChange extends PathChange {
  added: number | null;
  removed: number | null;
}

const entry = (mode: string, oid: string): Entry | null => (mode === '000000' ? null : { mode, oid });

/** Output of `diff-tree -r -z --raw --numstat --no-renames`. */
export function readChanges(output: string): CountedChange[] {
  const fields = output.split('\0');
  const changes = new Map<string, CountedChange>();
  for (let i = 0; i < fields.length; i++) {
    const field = fields[i];
    if (field.startsWith(':')) {
      const [oldMode, newMode, oldOid, newOid] = field.slice(1).split(' ');
      const path = fields[++i];
      changes.set(path, { path, before: entry(oldMode, oldOid), after: entry(newMode, newOid), added: null, removed: null });
    } else if (field) {
      const [, added, removed, path] = field.match(/^(\d+|-)\t(\d+|-)\t([\s\S]*)$/) ?? [];
      const change = changes.get(path);
      if (change && added !== '-') Object.assign(change, { added: Number(added), removed: Number(removed) });
    }
  }
  return [...changes.values()];
}

const MAX_LINES = 3_000;
const MAX_LINE = 2_000;

/** Output of `diff-tree -p` for one file. */
export function readLines(patch: string, isCut: boolean): FileLines {
  const lines: DiffLine[] = [];
  const all = patch.split('\n');
  const first = all.findIndex((line) => line.startsWith('@@'));
  let before = 0;
  let after = 0;
  const removed: string[] = [];
  const added: string[] = [];
  let part = -1;
  let isInPart = false;
  for (const line of first < 0 ? [] : all.slice(first)) {
    const header = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (header || line.startsWith(' ')) isInPart = false;
    else if (!isInPart && /^[+-]/.test(line)) {
      isInPart = true;
      part++;
    }
    if (header) {
      before = Number(header[1]);
      after = Number(header[2]);
      if (lines.length > 0) lines.push({ type: 'gap', text: '' });
      continue;
    }
    const text = line.slice(1);
    const shown = text.replace(/\r$/, '').slice(0, MAX_LINE);
    if (line.startsWith('+')) {
      added.push(text.replace(/\r$/, ''));
      lines.push({ type: 'added', text: shown, after: after++, part });
    } else if (line.startsWith('-')) {
      removed.push(text.replace(/\r$/, ''));
      lines.push({ type: 'removed', text: shown, before: before++, part });
    } else if (line.startsWith(' ')) {
      lines.push({ type: 'same', text: shown, before: before++, after: after++ });
    }
  }
  return {
    lines: lines.slice(0, MAX_LINES),
    isCut: isCut || lines.length > MAX_LINES,
    isOnlyLineEnds: !isCut && added.length > 0 && added.join('\n') === removed.join('\n') && !patch.includes('\n\\ No newline')
  };
}
