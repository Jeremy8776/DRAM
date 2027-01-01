/** Words and order for what a turn changed (components/changes-panel.ts). Pure. */
import type { ChangedFile, DiffLine, TurnSummary, UndoResult } from '../../shared/types/changes.js';

const MAX_QUOTE = 300;

export const filesText = (count: number) => `${count} ${count === 1 ? 'file' : 'files'}`;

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
