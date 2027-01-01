/**
 * Asks the user to pick one of several answers, in the words of whoever asks.
 *
 * Invariant: only a press on an answer counts. Closing the dialog in any way gives null, and no answer
 * has the focus at first, so that a stray Enter picks nothing.
 */
import { closeDialog, setActiveDialog } from './dialog-state.js';
import { createDialogOverlay, ensureDialogAnimations } from './dialog-utils.js';

interface Choice {
    id: string;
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
    /** Which chat asks, when it is not the one on screen. */
    from?: string;
    choices: Choice[];
}

function add(parent: HTMLElement, tag: string, className: string, text = ''): HTMLElement {
    const element = document.createElement(tag);
    element.className = className;
    // Text only: these words come from an agent.
    if (text) element.textContent = text;
    parent.appendChild(element);
    return element;
}

export function showChoiceDialog({ title, message, detail = '', raw = '', rawLabel = 'Show exactly what was sent', from = '', choices }: ChoiceQuestion): Promise<string | null> {
    return new Promise((resolve) => {
        closeDialog();
        const overlay = createDialogOverlay();
        const box = add(overlay, 'div', 'dialog-box dialog-choice');
        box.setAttribute('role', 'alertdialog');
        box.setAttribute('aria-modal', 'true');
        box.setAttribute('aria-label', title);
        box.tabIndex = -1;

        if (from) add(box, 'p', 'dialog-choice-from', `In another chat: ${from}`);
        add(box, 'h3', 'dialog-choice-title', title);
        add(box, 'p', 'dialog-choice-message', message);
        if (detail) add(box, 'pre', 'dialog-choice-detail', detail);
        if (raw) {
            const more = add(box, 'details', 'dialog-choice-raw');
            add(more, 'summary', '', rawLabel);
            add(more, 'pre', 'dialog-choice-detail', raw);
        }

        const answer = (id: string | null) => {
            resolve(id);
            closeDialog();
        };
        const buttons = add(box, 'div', 'dialog-choice-buttons');
        for (const { id, label, tone, lasting } of choices) {
            const button = add(buttons, 'button', `dialog-choice-button ${tone}`, label) as HTMLButtonElement;
            button.type = 'button';
            if (lasting) add(button, 'span', 'dialog-choice-note', 'from now on');
            button.addEventListener('click', () => answer(id));
        }

        overlay.addEventListener('click', (event) => { if (event.target === overlay) answer(null); });
        const handleEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') answer(null); };
        document.addEventListener('keydown', handleEscape);

        ensureDialogAnimations();
        setActiveDialog({ overlay, handleEscape, onClose: () => resolve(null) });
        document.body.appendChild(overlay);
        box.focus();
    });
}
