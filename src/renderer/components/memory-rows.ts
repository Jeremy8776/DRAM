/**
 * What an agent proposes for the user's memory, below its reply, with a button that adds it.
 *
 * Invariants:
 * - The whole line is on screen, as plain text, beside the button. Nothing is added without a press on it.
 * - A proposal asks for nothing: the user can leave it, and it is still there in a saved chat.
 */
import { splitProposals } from '../../shared/reply-proposals.js';
import { plainError } from '../modules/agent-text.js';
import { showToast } from './dialog-toast.js';
import { add } from './dialog-utils.js';

const KNOWN = 'In your memory';

function settle(row: HTMLElement): void {
    row.querySelector('button')?.remove();
    add(row, 'span', 'memory-row-state', KNOWN);
}

function addRow(place: HTMLElement, line: string): HTMLElement {
    const row = add(place, 'div', 'work-row memory-row');
    const words = add(row, 'div', 'memory-row-words');
    add(words, 'span', 'memory-row-label', 'For your memory');
    add(words, 'span', 'memory-row-line', line);
    return row;
}

function addButton(row: HTMLElement, line: string): void {
    const button = add(row, 'button', 'dialog-choice-button no', 'Add') as HTMLButtonElement;
    button.type = 'button';
    button.setAttribute('aria-label', `Add to your memory: ${line}`);
    button.title = 'Every agent gets it in new chats';
    button.addEventListener('click', async () => {
        button.disabled = true;
        try {
            await window.dram.brain.remember(line);
            settle(row);
            row.setAttribute('role', 'status');
        } catch (err) {
            button.disabled = false;
            showToast({ message: plainError(err), type: 'error', duration: 10_000 });
        }
    });
}

/** Only for a reply that is over, because a line that still grows could be added by half. */
export async function drawMemoryRows(message: HTMLElement, { role, content, streaming, meta }: { role: string; content?: string; streaming?: boolean; meta?: { failed?: boolean } }): Promise<void> {
    if (role !== 'assistant' || streaming || meta?.failed || message.querySelector('.memory-rows')) return;
    const { lines } = splitProposals(content || '');
    if (!lines.length) return;
    const place = document.createElement('div');
    place.className = 'message-rows memory-rows';
    message.querySelector('.message-meta')?.before(place);
    const rows = lines.map((line) => addRow(place, line));
    const known = await window.dram.brain.remembers(lines).catch((): boolean[] => []);
    rows.forEach((row, i) => { if (known[i]) settle(row); else addButton(row, lines[i]); });
}
