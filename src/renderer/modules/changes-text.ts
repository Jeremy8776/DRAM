/** Words and order for what a turn changed (components/changes-panel.ts). Pure. */
import type { ChangedFile, DiffLine, TurnSummary, UndoResult } from '../../shared/types/changes.js';
import { changedLines } from '../../shared/message-parts.js';
import type { MessagePart } from '../../shared/types/message-parts.js';

/** Files that a tool writes. People read them last. */
const WRITTEN_BY_TOOLS = /(^|\/)(package-lock\.json|pnpm-lock\.yaml|npm-shrinkwrap\.json|go\.sum|[^/]+\.(lock|map|min\.js|min\.css|snap))$|(^|\/)(dist|build|out|generated)\//;
const MAX_QUOTE = 300;

export const filesText = (count: number) => `${count} ${count === 1 ? 'file' : 'files'}`;

export const inReadingOrder = (files: ChangedFile[]) =>
    [...files].sort((a, b) => Number(WRITTEN_BY_TOOLS.test(a.path)) - Number(WRITTEN_BY_TOOLS.test(b.path)) || (a.path < b.path ? -1 : 1));

export function turnText({ at, files }: TurnSummary, now = new Date()): string {
    const date = new Date(at);
    const time = date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    const day = date.toDateString() === now.toDateString() ? 'Today' : date.toLocaleDateString('en-GB');
    return `${day} ${time}, ${filesText(files)}`;
}

const BACK = { added: 'Delete', deleted: 'Bring back', changed: 'Restore' };

/** What an undo does to each file, one on each line. */
export const undoPlan = (files: ChangedFile[]) => files.map(({ kind, path }) => `${BACK[kind]} ${path}`).join('\n');

export function resultText({ done, left }: UndoResult, verb: string): string {
    const changed = done.length ? `${filesText(done.length)} ${verb}.` : 'No file was changed.';
    return [changed, ...left.map(({ path, why }) => `Left as it is: ${path}. ${why}`)].join('\n');
}

/** A note on one line, as the user would write it in a message. */
export function noteText(path: string, { type, text, before, after }: DiffLine, note: string): string {
    const where = type === 'removed' ? `removed line ${before}` : `line ${after}`;
    const quote = text.length > MAX_QUOTE ? `${text.slice(0, MAX_QUOTE)}...` : text;
    return `In ${path}, ${where}:\n> ${quote}\n${note.trim()}`;
}

export interface ReportedFile {
    path: string;
    lines: DiffLine[];
    isCut: boolean;
}

/** What the agent itself said that it changed. Used when DRAM has no copies. */
export function reportedFiles(parts: MessagePart[] = []): ReportedFile[] {
    const files = new Map<string, ReportedFile>();
    for (const part of parts) {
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
