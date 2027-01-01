/**
 * The lines of one changed file, with a place to write a note on each.
 *
 * Invariant: everything is written as plain text, never as HTML, because it comes from a file.
 */
import type { DiffLine, FileLines } from '../../shared/types/changes.js';
import { noteText } from '../modules/changes-text.js';
import { add } from './dialog-utils.js';
import { addNumber, moveAlong, openNote } from './note-form.js';

const AT_ONCE = 1000;
const SIGNS = { added: '+', removed: '-', same: ' ', gap: '' };
const WORDS = { added: 'added, ', removed: 'removed, ', same: '', gap: '' };

function addLine(body: HTMLElement, path: string, line: DiffLine, isStop: boolean, canNote: boolean): void {
    if (line.type === 'gap') {
        add(body, 'div', 'changes-gap', '...');
        return;
    }
    const row = add(body, 'div', `changes-line ${line.type}`);
    const number = line.after ?? line.before;
    // What an agent reports has no line numbers, so there is nothing to point at.
    if (number !== undefined && !canNote) {
        add(row, 'span', 'changes-number', String(number));
    } else if (number !== undefined) {
        addNumber(row, number, `Line ${number}, ${WORDS[line.type]}write a note`, isStop, (button) => openNote(row, button, {
            label: `Note on line ${number}`, write: (note) => noteText(path, line, note)
        }));
    }
    add(row, 'span', 'changes-sign', SIGNS[line.type]).setAttribute('aria-hidden', 'true');
    add(row, 'code', 'changes-text', line.text);
}

/** Without `canNote`, for a place that covers the message box. */
export function showLines(body: HTMLElement, path: string, { lines, isCut, isOnlyLineEnds }: FileLines, { canNote } = { canNote: true }): void {
    body.replaceChildren();
    if (isOnlyLineEnds) add(body, 'p', 'changes-hint', 'Only the ends of the lines changed. The words are the same.');
    if (lines.length === 0 && !isOnlyLineEnds) add(body, 'p', 'changes-hint', 'There are no lines to show. The file is empty, or it is not text.');
    const list = add(body, 'div', 'changes-lines');
    list.addEventListener('keydown', (event) => moveAlong(list, event));
    const firstWithNumber = lines.findIndex((line) => line.type !== 'gap');
    const more = (from: number) => {
        lines.slice(from, from + AT_ONCE).forEach((line, i) => addLine(list, path, line, from + i === firstWithNumber, canNote));
        const rest = lines.length - from - AT_ONCE;
        if (rest > 0) {
            const button = add(body, 'button', 'agents-link', `Show more (${rest.toLocaleString('en-GB')} lines left)`) as HTMLButtonElement;
            button.type = 'button';
            button.addEventListener('click', () => { button.remove(); more(from + AT_ONCE); });
        } else if (isCut) {
            add(body, 'p', 'changes-hint', 'This change is too long to show in full.');
        }
    };
    more(0);
}
