/** Rows with words on the left and buttons on the right, for the lists in Settings. */
import { plainError } from '../../modules/agent-text.js';
import { showToast } from '../dialog-toast.js';
import { add } from '../dialog-utils.js';

export function addListRow(list: HTMLElement, title: string, lines: string[]): HTMLElement {
    const row = add(list, 'li', 'saved-chat worktree-row');
    const words = add(row, 'div', 'worktree-words');
    add(words, 'span', 'saved-chat-title', title).title = title;
    for (const line of lines) add(words, 'span', 'saved-chat-about', line).title = line;
    return row;
}

/** `about` is what it acts on, for someone who hears the button without the row. */
export function addRowButton(row: HTMLElement, text: string, about: string, onPress: () => Promise<void>): void {
    const button = add(row, 'button', 'dialog-choice-button no', text) as HTMLButtonElement;
    button.type = 'button';
    button.setAttribute('aria-label', `${text}: ${about}`);
    button.addEventListener('click', async () => {
        button.disabled = true;
        await onPress().catch((err) => { showToast({ message: plainError(err), type: 'error' }); });
        button.disabled = false;
    });
}
