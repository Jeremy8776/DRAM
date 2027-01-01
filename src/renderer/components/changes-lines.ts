/**
 * The lines of one changed file, with a place to write a note on each.
 *
 * Invariants:
 * - Everything is written as plain text, never as HTML, because it comes from a file.
 * - A note goes into the message box, and nothing is sent. The user does that.
 */
import type { DiffLine, FileLines } from '../../shared/types/changes.js';
import { noteText } from '../modules/changes-text.js';
import { elements } from '../modules/elements.js';
import { add } from './dialog-utils.js';
import { showToast } from './dialog-toast.js';

const AT_ONCE = 1000;
const SIGNS = { added: '+', removed: '-', same: ' ', gap: '' };
const WORDS = { added: 'added, ', removed: 'removed, ', same: '', gap: '' };

function putInMessage(text: string): void {
    const input = elements.messageInput as HTMLTextAreaElement;
    input.value = [input.value.trimEnd(), text].filter(Boolean).join('\n\n');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.scrollTop = input.scrollHeight;
    showToast({ message: 'Your note is in the message box. Send it when you are ready.', type: 'success' });
}

function openNote(row: HTMLElement, path: string, line: DiffLine, back: HTMLElement): void {
    const open = row.nextElementSibling;
    if (open?.classList.contains('changes-note')) {
        open.querySelector('textarea')?.focus();
        return;
    }
    const box = document.createElement('form');
    box.className = 'changes-note';
    const input = add(box, 'textarea', 'mono-input') as HTMLTextAreaElement;
    input.rows = 2;
    input.placeholder = 'What should the agent do here?';
    input.setAttribute('aria-label', `Note on line ${line.after ?? line.before}`);
    const buttons = add(box, 'div', 'changes-note-buttons');
    const close = () => { box.remove(); back.focus(); };
    const cancel = add(buttons, 'button', 'dialog-choice-button no', 'Cancel') as HTMLButtonElement;
    cancel.type = 'button';
    cancel.addEventListener('click', close);
    (add(buttons, 'button', 'dialog-choice-button yes', 'Add to message') as HTMLButtonElement).type = 'submit';
    box.addEventListener('submit', (event) => {
        event.preventDefault();
        if (!input.value.trim()) return input.focus();
        putInMessage(noteText(path, line, input.value));
        close();
    });
    input.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
            event.stopPropagation();
            close();
        } else if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
            event.preventDefault();
            box.requestSubmit();
        }
    });
    row.after(box);
    input.focus();
}

/** Only one line number is a tab stop. Up and Down go to the others. */
function moveAlong(body: HTMLElement, event: KeyboardEvent): void {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const all = [...body.querySelectorAll<HTMLButtonElement>('.changes-number')];
    const at = all.indexOf(event.target as HTMLButtonElement);
    const next = all[at + (event.key === 'ArrowDown' ? 1 : -1)];
    if (at < 0 || !next) return;
    event.preventDefault();
    all[at].tabIndex = -1;
    next.tabIndex = 0;
    next.focus();
}

function addLine(body: HTMLElement, path: string, line: DiffLine, isStop: boolean): void {
    if (line.type === 'gap') {
        add(body, 'div', 'changes-gap', '...');
        return;
    }
    const row = add(body, 'div', `changes-line ${line.type}`);
    const number = line.after ?? line.before;
    // What an agent reports has no line numbers, so there is nothing to point at.
    if (number !== undefined) {
        const button = add(row, 'button', 'changes-number', String(number)) as HTMLButtonElement;
        button.type = 'button';
        button.tabIndex = isStop ? 0 : -1;
        button.title = 'Write a note on this line';
        button.setAttribute('aria-label', `Line ${number}, ${WORDS[line.type]}write a note`);
        button.addEventListener('click', () => openNote(row, path, line, button));
    }
    add(row, 'span', 'changes-sign', SIGNS[line.type]).setAttribute('aria-hidden', 'true');
    add(row, 'code', 'changes-text', line.text);
}

export function showLines(body: HTMLElement, path: string, { lines, isCut, isOnlyLineEnds }: FileLines): void {
    body.replaceChildren();
    if (isOnlyLineEnds) add(body, 'p', 'changes-hint', 'Only the ends of the lines changed. The words are the same.');
    if (lines.length === 0 && !isOnlyLineEnds) add(body, 'p', 'changes-hint', 'There are no lines to show. The file is empty, or it is not text.');
    const list = add(body, 'div', 'changes-lines');
    list.addEventListener('keydown', (event) => moveAlong(list, event));
    const firstWithNumber = lines.findIndex((line) => line.type !== 'gap');
    const more = (from: number) => {
        lines.slice(from, from + AT_ONCE).forEach((line, i) => addLine(list, path, line, from + i === firstWithNumber));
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
