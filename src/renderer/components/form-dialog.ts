/** A dialog with a form: its frame, its fields, and how it closes. What is in it is the caller's. */
import { closeDialog, setActiveDialog } from './dialog-state.js';
import { add, createDialogOverlay, ensureDialogAnimations } from './dialog-utils.js';

export function addField<Field extends HTMLElement>(form: HTMLElement, tag: string, label: string, note: string): Field {
    const box = add(form, 'label', 'agents-field');
    add(box, 'span', 'agents-heading', label);
    const field = add(box, tag, 'mono-input') as Field;
    if (note) add(box, 'span', 'agents-note', note);
    return field;
}

/** Nothing typed here is corrected or remembered, because it is an address, a name or a key. */
export const setUpInput = (field: HTMLInputElement, value: string, placeholder: string): HTMLInputElement =>
    Object.assign(field, { type: 'text', autocomplete: 'off', spellcheck: false, value, placeholder });

export const addInput = (form: HTMLElement, label: string, note: string, value: string, placeholder: string): HTMLInputElement =>
    setUpInput(addField<HTMLInputElement>(form, 'input', label, note), value, placeholder);

export function addOption(select: HTMLSelectElement, value: string, text: string): void {
    (add(select, 'option', '', text) as HTMLOptionElement).value = value;
}

export interface FormDialog {
    box: HTMLElement;
    form: HTMLFormElement;
    /** Puts the status line and the buttons below the fields, then shows the dialog. `onClose` must forget any key. */
    open(action: string, first: HTMLElement, onClose: () => void): { next: HTMLButtonElement; say(text: string, tone?: '' | 'bad'): void };
}

/** With `isKept`, a press beside the dialog does not close it, because that would lose what the user wrote. */
export function createFormDialog(title: string, about: string, { isKept = false } = {}): FormDialog {
    closeDialog();
    const overlay = createDialogOverlay();
    const box = add(overlay, 'div', 'dialog-box dialog-choice');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', title);
    add(box, 'h3', 'dialog-choice-title', title);
    add(box, 'p', 'dialog-choice-message', about);
    const form = add(box, 'form', 'agents-form') as HTMLFormElement;

    return {
        box,
        form,
        open(action, first, onClose) {
            const status = add(form, 'p', 'agents-status');
            status.setAttribute('role', 'status');
            const buttons = add(form, 'div', 'dialog-choice-buttons');
            const cancel = add(buttons, 'button', 'dialog-choice-button no', 'Cancel') as HTMLButtonElement;
            cancel.type = 'button';
            cancel.addEventListener('click', closeDialog);
            const next = add(buttons, 'button', 'dialog-choice-button yes', action) as HTMLButtonElement;
            next.type = 'submit';

            const opener = document.activeElement as HTMLElement | null;
            overlay.addEventListener('mousedown', (event) => { if (event.target === overlay && !isKept) closeDialog(); });
            const handleEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') closeDialog(); };
            document.addEventListener('keydown', handleEscape);
            ensureDialogAnimations();
            setActiveDialog({ overlay, handleEscape, onClose: () => {
                onClose();
                if (opener?.isConnected) opener.focus();
            } });
            document.body.appendChild(overlay);
            first.focus();
            return {
                next,
                say(text, tone = '') {
                    status.textContent = text;
                    status.dataset.tone = tone;
                }
            };
        }
    };
}
