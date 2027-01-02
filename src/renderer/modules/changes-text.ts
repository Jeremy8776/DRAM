/** Words and order for what a turn changed (components/changes-panel.ts). Pure. */
import { ALL_TURNS } from '../../shared/types/changes.js';
import type { ChangedFile, DiffLine, FileState, TurnSummary, UndoResult } from '../../shared/types/changes.js';

const MAX_QUOTE = 300;

export const filesText = (count: number) => `${count} ${count === 1 ? 'file' : 'files'}`;

export function turnText({ at, files }: TurnSummary, now = new Date()): string {
    const date = new Date(at);
    const time = date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    const day = date.toDateString() === now.toDateString() ? 'Today' : date.toLocaleDateString('en-GB');
    return `${day} ${time}, ${filesText(files)}`;
}

const states = (later: string): Record<FileState, string> => ({ 'as-left': '', undone: 'undone', partly: 'partly undone', later, blocked: 'cannot be undone' });

const ONE_TURN = { undo: 'Undo this turn', start: 'the turn', states: states('changed after the turn') };
const EVERY_TURN = { undo: 'Undo all turns', start: 'the first turn', states: states('changed after the last turn') };

/** One turn, and all turns as one change, each have their own words. */
export const turnWords = (turnId: string) => (turnId === ALL_TURNS ? EVERY_TURN : ONE_TURN);

export const keptText = (kept: number, all: number) => (kept === all ? `You looked at ${all === 1 ? 'the file' : `all ${all} files`}.` : `You looked at ${kept} of ${filesText(all)}.`);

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
