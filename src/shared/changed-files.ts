/** Changed files, in the order people read them, and as an agent reported them. Main and the interface use it. Pure. */
import { changedLines } from './message-parts.js';
import type { DiffLine } from './types/changes.js';
import type { MessagePart } from './types/message-parts.js';

/** Files that a tool writes. People read them last. */
const WRITTEN_BY_TOOLS = /(^|\/)(package-lock\.json|pnpm-lock\.yaml|npm-shrinkwrap\.json|go\.sum|[^/]+\.(lock|map|min\.js|min\.css|snap))$|(^|\/)(dist|build|out|generated)\//;

export const inReadingOrder = <File extends { path: string }>(files: File[]): File[] =>
  [...files].sort((a, b) => Number(WRITTEN_BY_TOOLS.test(a.path)) - Number(WRITTEN_BY_TOOLS.test(b.path)) || (a.path < b.path ? -1 : 1));

export interface ReportedFile {
  path: string;
  lines: DiffLine[];
  isCut: boolean;
}

/** What the agent itself said that it or its subagents changed. Used when DRAM has no copies. */
export function reportedFiles(parts: MessagePart[] = []): ReportedFile[] {
  const files = new Map<string, ReportedFile>();
  for (const part of parts.flatMap((each) => (each.type === 'agent' ? each.parts : [each]))) {
    if (part.type !== 'diff') continue;
    const { before, after } = changedLines(part.oldText ?? '', part.newText);
    const file = files.get(part.path) ?? { path: part.path, lines: [], isCut: false };
    if (file.lines.length > 0) file.lines.push({ type: 'gap', text: '' });
    file.lines.push(...before.map((text) => ({ type: 'removed' as const, text })), ...after.map((text) => ({ type: 'added' as const, text })));
    file.isCut ||= Boolean(part.shortened);
    files.set(part.path, file);
  }
  return [...files.values()];
}
