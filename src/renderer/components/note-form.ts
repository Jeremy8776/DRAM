/**
 * A place to write a note on one line of a change or a plan, and the line numbers that open it.
 *
 * Invariant: a note goes into the message box, and nothing is sent. The user does that.
 */
import { add } from './dialog-utils.js';
import { putInMessage } from './message-box.js';

export interface NoteForm {
    /** Names the line for a screen reader. */
    label: string;
    /** What goes into the message box. */
    write(note: string): string;
    onClose?(): void;
}

export const hasOpenNote = (body: Element | null | undefined) => Boolean(body?.querySelector('.changes-note'));

/** Opens below the row. `back` gets the focus afterwards. */
export function openNote(row: HTMLElement, back: HTMLElement, { label, write, onClose }: NoteForm): void {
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
    input.setAttribute('aria-label', label);
    const buttons = add(box, 'div', 'changes-note-buttons');
    const close = () => { box.remove(); back.focus(); onClose?.(); };
    const cancel = add(buttons, 'button', 'dialog-choice-button no', 'Cancel') as HTMLButtonElement;
    cancel.type = 'button';
    cancel.addEventListener('click', close);
    (add(buttons, 'button', 'dialog-choice-button yes', 'Add to message') as HTMLButtonElement).type = 'submit';
    box.addEventListener('submit', (event) => {
        event.preventDefault();
        if (!input.value.trim()) return input.focus();
        putInMessage(write(input.value), 'Your note is in the message box. Send it when you are ready.');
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

/** A line number that opens a note. Only one of them is a tab stop. */
export function addNumber(row: HTMLElement, number: number, label: string, isStop: boolean, onPress: (button: HTMLButtonElement) => void): void {
    const button = add(row, 'button', 'changes-number', String(number)) as HTMLButtonElement;
    button.type = 'button';
    button.tabIndex = isStop ? 0 : -1;
    button.title = 'Write a note on this line';
    button.setAttribute('aria-label', label);
    button.addEventListener('click', () => onPress(button));
}

/** Up and Down go from one line number to the next. */
export function moveAlong(body: HTMLElement, event: KeyboardEvent): void {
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
