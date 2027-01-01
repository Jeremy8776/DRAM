/**
 * Asks the user to pick one of several answers, in the words of whoever asks. A question from a chat uses the
 * same words and buttons in its card (question-card.ts).
 *
 * Invariant: only a press on an answer counts. Closing the dialog in any way gives null, and no answer
 * has the focus at first, so that a stray Enter picks nothing.
 */
import { closeDialog, setActiveDialog } from './dialog-state.js';
import { add, createDialogOverlay, ensureDialogAnimations } from './dialog-utils.js';

export interface Choice<Id = string> {
    id: Id;
    label: string;
    /** `lasting` answers go on after this question. */
    tone: 'yes' | 'no';
    lasting: boolean;
}

interface ChoiceQuestion {
    title: string;
    message: string;
    detail?: string;
    /** What was sent, word for word, for whoever wants to look. */
    raw?: string;
    rawLabel?: string;
    choices: Choice[];
}

export function addWords(box: HTMLElement, { title, message, detail = '', raw = '', rawLabel = 'Show exactly what was sent' }: Omit<ChoiceQuestion, 'choices'>): void {
    add(box, 'h3', 'dialog-choice-title', title);
    add(box, 'p', 'dialog-choice-message', message);
    if (detail) add(box, 'pre', 'dialog-choice-detail', detail);
    if (!raw) return;
    const more = add(box, 'details', 'dialog-choice-raw');
    add(more, 'summary', '', rawLabel);
    add(more, 'pre', 'dialog-choice-detail', raw);
}

export function addButtons<Id>(box: HTMLElement, choices: Choice<Id>[], answer: (id: Id) => void): void {
    const buttons = add(box, 'div', 'dialog-choice-buttons');
    for (const { id, label, tone, lasting } of choices) {
        const button = add(buttons, 'button', `dialog-choice-button ${tone}`, label) as HTMLButtonElement;
        button.type = 'button';
        if (lasting) add(button, 'span', 'dialog-choice-note', 'from now on');
        button.addEventListener('click', () => answer(id));
    }
}

export function showChoiceDialog(question: ChoiceQuestion): Promise<string | null> {
    return new Promise((resolve) => {
        closeDialog();
        const overlay = createDialogOverlay();
        const box = add(overlay, 'div', 'dialog-box dialog-choice');
        box.setAttribute('role', 'alertdialog');
        box.setAttribute('aria-modal', 'true');
        box.setAttribute('aria-label', question.title);
        box.tabIndex = -1;

        const answer = (id: string | null) => {
            resolve(id);
            closeDialog();
        };
        addWords(box, question);
        addButtons(box, question.choices, answer);

        overlay.addEventListener('click', (event) => { if (event.target === overlay) answer(null); });
        const handleEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') answer(null); };
        document.addEventListener('keydown', handleEscape);

        ensureDialogAnimations();
        setActiveDialog({ overlay, handleEscape, onClose: () => resolve(null) });
        document.body.appendChild(overlay);
        box.focus();
    });
}
