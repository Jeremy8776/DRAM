/** Lets the user write one line for the memory that every agent gets. */
import { MAX_MEMORY_LINE } from '../../shared/memory-line.js';
import { plainError } from '../modules/agent-text.js';
import { closeDialog } from './dialog-state.js';
import { showToast } from './dialog-toast.js';
import { addInput, createFormDialog } from './form-dialog.js';

export function askMemoryLine(onAdded?: () => void): void {
    const { form, open } = createFormDialog('Add to your memory', 'One thing that every agent should remember, in one line. New chats get it.');
    const input = addInput(form, 'Line', 'Do not write a key or a password, because every agent reads it.', '', 'I write dates as dd/mm/yyyy');
    input.maxLength = MAX_MEMORY_LINE;
    input.spellcheck = true;
    const { next, say } = open('Add', input, () => { });
    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        next.disabled = true;
        try {
            if (!input.value.trim()) throw new Error('Write what every agent should remember.');
            await window.dram.brain.remember(input.value);
            closeDialog();
            showToast({ message: 'It is in your memory. New chats get it.', type: 'success' });
            onAdded?.();
        } catch (err) {
            say(plainError(err), 'bad');
            next.disabled = false;
        }
    });
}
