/** Where the user types the command that says when the work in a chat is done. */
import { MAX_RETRIES, USUAL_MINUTES, USUAL_RETRIES } from '../../shared/types/checks.js';
import { plainError } from '../modules/agent-text.js';
import { checkOf } from '../modules/checks.js';
import { readNames } from '../modules/check-text.js';
import { isWaiting } from '../modules/turns.js';
import { closeDialog, setActiveDialog } from './dialog-state.js';
import { add, createDialogOverlay, ensureDialogAnimations } from './dialog-utils.js';

const ABOUT = 'After each turn that changes a file, DRAM runs this command in the chat\'s folder. When it fails, DRAM sends the end of its output to the agent. So the command should print no secrets.';

/** What the user can pick, in minutes. */
const LIMITS = [5, 10, 30, 60, 120, 240];

function addField<Field extends HTMLElement>(form: HTMLElement, tag: string, label: string, note = ''): Field {
    const box = add(form, 'label', 'agents-field');
    add(box, 'span', 'agents-heading', label);
    const field = add(box, tag, 'mono-input') as Field;
    if (note) add(box, 'span', 'agents-note', note);
    return field;
}

export function showCheckDialog(chatId: string): void {
    closeDialog();
    const check = checkOf(chatId);
    const overlay = createDialogOverlay();
    const box = add(overlay, 'div', 'dialog-box dialog-choice check-dialog');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', 'Done when');
    add(box, 'h3', 'dialog-choice-title', 'Done when this command passes');
    add(box, 'p', 'dialog-choice-message', ABOUT);

    const form = add(box, 'form', 'agents-form') as HTMLFormElement;
    const command = addField<HTMLInputElement>(form, 'input', 'Command');
    command.type = 'text';
    command.autocomplete = 'off';
    command.spellcheck = false;
    command.placeholder = 'npm test';
    command.value = check?.command ?? '';
    const protect = addField<HTMLTextAreaElement>(form, 'textarea', 'Files that must not change',
        'Optional. One file or folder on each line, such as the tests. When one changes, DRAM does not run the command and tells you.');
    protect.spellcheck = false;
    protect.value = check?.protect.join('\n') ?? '';
    const retries = addField<HTMLSelectElement>(form, 'select', 'How often DRAM may send a failure back', 'After each message of yours.');
    for (let count = 0; count <= MAX_RETRIES; count++) {
        const option = add(retries, 'option', '', count === 0 ? 'Never, only show it' : count === 1 ? 'Once' : `${count} times`) as HTMLOptionElement;
        option.value = String(count);
    }
    retries.value = String(check?.retries ?? USUAL_RETRIES);
    const minutes = addField<HTMLSelectElement>(form, 'select', 'How long it may run', 'Then DRAM stops it, and that counts as a failure.');
    for (const limit of LIMITS) (add(minutes, 'option', '', `${limit} minutes`) as HTMLOptionElement).value = String(limit);
    minutes.value = String(check?.minutes ?? USUAL_MINUTES);
    const status = add(form, 'p', 'agents-status');
    status.setAttribute('role', 'alert');
    status.dataset.tone = 'bad';

    const buttons = add(form, 'div', 'dialog-choice-buttons');
    const save = async (isOn: boolean, act: () => Promise<void> = async () => { }) => {
        status.textContent = '';
        for (const button of buttons.querySelectorAll('button')) button.disabled = true;
        try {
            await window.dram.checks.set(chatId, { command: command.value, protect: readNames(protect.value), retries: Number(retries.value), minutes: Number(minutes.value), isOn });
            await act();
            if (box.isConnected) closeDialog();
        } catch (err) {
            status.textContent = plainError(err);
            for (const button of buttons.querySelectorAll('button')) button.disabled = false;
        }
    };
    const addButton = (text: string, tone: 'yes' | 'no', onPress?: () => void) => {
        const button = add(buttons, 'button', `dialog-choice-button ${tone}`, text) as HTMLButtonElement;
        button.type = onPress ? 'button' : 'submit';
        if (onPress) button.addEventListener('click', onPress);
    };
    addButton('Cancel', 'no', closeDialog);
    if (check?.isOn) addButton('Turn off', 'no', () => { void save(false); });
    if (!isWaiting(chatId)) addButton(check?.isOn ? 'Save and run now' : 'Turn on and run now', 'no', () => { void save(true, () => window.dram.checks.run(chatId)); });
    addButton(check?.isOn ? 'Save' : 'Turn on', 'yes');
    form.addEventListener('submit', (event) => {
        event.preventDefault();
        void save(true);
    });

    const opener = document.activeElement as HTMLElement | null;
    overlay.addEventListener('mousedown', (event) => { if (event.target === overlay) closeDialog(); });
    const handleEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') closeDialog(); };
    document.addEventListener('keydown', handleEscape);
    ensureDialogAnimations();
    setActiveDialog({ overlay, handleEscape, onClose: () => {
        // Saving draws the bar with its button again.
        (opener?.isConnected ? opener : document.querySelector<HTMLElement>('.chat-bar-check'))?.focus();
    } });
    document.body.appendChild(overlay);
    command.focus();
}
