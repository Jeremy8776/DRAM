/** How the check of the chat on screen goes, above its message box. Nothing is shown when there is no news. */
import type { CheckResult } from '../../shared/types/checks.js';
import { plainError } from '../modules/agent-text.js';
import { CHECK_EVENT, resultOf, stopCheck } from '../modules/checks.js';
import { checkTitle } from '../modules/check-text.js';
import { state } from '../modules/state.js';
import { openChanges } from './changes-panel.js';
import { showToast } from './dialog-toast.js';
import { add } from './dialog-utils.js';
import { showHandover } from './handover-dialog.js';

/** What the row shows now. An agent's news must not close an output that the user opened. */
let drawn = '';

async function stopAll(chatId: string): Promise<void> {
    await stopCheck(chatId);
    // After the answer, so that a message which main sent just before is stopped too.
    const { stopChat } = await import('../modules/socket.js');
    stopChat(chatId);
}

function addActions(row: HTMLElement, chatId: string, { phase, canSend }: CheckResult): void {
    const actions = add(row, 'div', 'check-row-actions');
    const addAction = (text: string, act: () => Promise<unknown>, tone: 'yes' | 'no' = 'no') => {
        const button = add(actions, 'button', `dialog-choice-button ${tone}`, text) as HTMLButtonElement;
        button.type = 'button';
        button.addEventListener('click', () => {
            // The button goes away with the row.
            document.getElementById('message-input')?.focus();
            act().catch((err) => { showToast({ message: plainError(err), type: 'error' }); });
        });
    };
    if (phase === 'running' || phase === 'sent') {
        addAction('Stop', () => stopAll(chatId));
        return;
    }
    if (canSend) addAction('Send to the agent', () => window.dram.checks.send(chatId), 'yes');
    if (phase === 'failed' && canSend) addAction('Ask another agent', () => showHandover(chatId, 'fresh'));
    if (phase === 'refused') addAction('Show changes', () => openChanges(chatId));
    if (phase !== 'passed') addAction(phase === 'refused' ? 'Run anyway' : 'Run again', () => window.dram.checks.run(chatId));
    addAction('Close', () => stopCheck(chatId));
}

function render(): void {
    const place = document.getElementById('check-row');
    if (!place) return;
    const chatId = state.currentSessionId;
    const result = resultOf(chatId);
    const title = result ? checkTitle(result) : '';
    const wanted = title ? JSON.stringify([chatId, result]) : '';
    if (wanted === drawn) return;
    drawn = wanted;
    place.replaceChildren();
    if (!result || !title) return;

    const row = add(place, 'section', 'check-row');
    row.dataset.phase = result.phase;
    row.setAttribute('aria-label', 'Done when');
    const head = add(row, 'div', 'check-row-head');
    const words = add(head, 'div', 'check-row-words');
    words.setAttribute('role', 'status');
    add(words, 'span', 'check-row-title', title);
    add(words, 'code', 'check-row-command', result.command).title = result.command;
    addActions(head, chatId, result);
    if (result.why) add(row, 'p', 'check-row-why', result.why);
    if (!result.output) return;
    const more = add(row, 'details', 'check-row-output') as HTMLDetailsElement;
    more.open = result.phase === 'failed';
    add(more, 'summary', '', 'The end of its output');
    const text = add(more, 'pre', '', result.output);
    text.tabIndex = 0;
    const toEnd = () => { text.scrollTop = text.scrollHeight; };
    more.addEventListener('toggle', toEnd);
    toEnd();
}

export function initCheckRow(): void {
    window.addEventListener(CHECK_EVENT, render);
    window.addEventListener('dram:session:changed', render);
    render();
}
