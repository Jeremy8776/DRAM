/**
 * The parts of one changed file: each run of lines that were added or removed together. One can be taken back, and put
 * there again, while the rest of the file stays as it is. Pure.
 *
 * Invariants:
 * - Lines are moved byte for byte, with their ends.
 * - A part is moved only when nothing else changed in it or right beside it. Otherwise it is "later", and left alone.
 */
import type { PartState } from '../../shared/types/changes.js';

/** Lines, counted from 0. With a count of 0, it is the place before the line `at`. */
interface Range {
  at: number;
  count: number;
}

export interface Part {
  before: Range;
  after: Range;
}

/** Reads the patch of one file. Its parts have the same order as the runs of lines in `readLines`. */
export function readParts(patch: string): Part[] {
  const parts: Part[] = [];
  const all = patch.split('\n');
  const first = all.findIndex((line) => line.startsWith('@@'));
  let before = 0;
  let after = 0;
  let part: Part | null = null;
  for (const line of first < 0 ? [] : all.slice(first)) {
    const header = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
    if (header) {
      // Git names the line above the place when a side has no lines.
      before = Number(header[1]) - (header[2] === '0' ? 0 : 1);
      after = Number(header[3]) - (header[4] === '0' ? 0 : 1);
      part = null;
    } else if (line.startsWith('+') || line.startsWith('-')) {
      if (!part) parts.push(part = { before: { at: before, count: 0 }, after: { at: after, count: 0 } });
      if (line.startsWith('+')) after = part.after.at + ++part.after.count;
      else before = part.before.at + ++part.before.count;
    } else if (line.startsWith(' ')) {
      part = null;
      before++;
      after++;
    }
  }
  return parts;
}

const isApart = (one: Range, other: Range) => one.at + one.count < other.at || other.at + other.count < one.at;

/**
 * `sinceAfter` is what differs between the end of the turn and now, and `sinceBefore` between its start and now. A part
 * is as the turn left it when nothing differs there from the end, and undone when nothing differs from the start.
 */
export function statesOf(parts: Part[], sinceBefore: Part[], sinceAfter: Part[]): PartState[] {
  return parts.map(({ before, after }) => {
    if (sinceAfter.every((each) => isApart(each.before, after))) return 'as-left';
    return sinceBefore.every((each) => isApart(each.before, before)) ? 'undone' : 'later';
  });
}

/** Each line with its end. */
function linesOf(content: Buffer): Buffer[] {
  const lines: Buffer[] = [];
  for (let from = 0; from < content.length;) {
    const end = content.indexOf(10, from);
    const to = end < 0 ? content.length : end + 1;
    lines.push(content.subarray(from, to));
    from = to;
  }
  return lines;
}

/**
 * `now` with one part as it is in `wanted`. `from` is where the part is in the content that `since` counts from, and
 * `to` is where it is in `wanted`.
 */
export function withPart(now: Buffer, wanted: Buffer, from: Range, to: Range, since: Part[]): Buffer {
  const moved = since.filter(({ before }) => before.at + before.count < from.at).reduce((sum, { before, after }) => sum + after.count - before.count, 0);
  const lines = linesOf(now);
  lines.splice(from.at + moved, from.count, ...linesOf(wanted).slice(to.at, to.at + to.count));
  return Buffer.concat(lines);
}
