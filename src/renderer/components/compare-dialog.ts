/** Starts a comparison: the user picks two agents, and DRAM opens two chats in two equal copies of the project. */
import { plainError } from '../modules/agent-text.js';
import { engineIdOf } from '../modules/chat-engines.js';
import { getDefaultFolder, reopen } from '../modules/chats.js';
import { checkOf } from '../modules/checks.js';
import { COMPARE_NOTES, compareIntro } from '../modules/compare-text.js';
import type { OfferedAgent } from '../modules/handover-text.js';
import { state } from '../modules/state.js';
import { removeTab, switchTab } from '../modules/tabs.js';
import { closeDialog, setActiveDialog } from './dialog-state.js';
import { showToast } from './dialog-toast.js';
import { add, createDialogOverlay, ensureDialogAnimations } from './dialog-utils.js';
import { findAgents } from './handover-dialog.js';

function addAgentField(form: HTMLElement, label: string, agents: OfferedAgent[], chosen?: string): HTMLSelectElement {
    const field = add(form, 'label', 'agents-field');
    add(field, 'span', 'agents-heading', label);
    const select = add(field, 'select', 'mono-input') as HTMLSelectElement;
    for (const { id, name } of agents) select.add(new Option(name, id, false, id === chosen));
    return select;
}

/** Shows both chats in place of the empty one that the user started from. The message box keeps its words. */
async function openSides(from: string, [left, right]: [string, string]): Promise<void> {
    await reopen(left);
    await reopen(right);
    switchTab(left);
    const start = state.sessions.find(({ id }) => id === from);
    if (start && !start.started && start.messages.length === 0) removeTab(from);
    document.getElementById('message-input')?.focus();
}

export async function showCompare(chatId: string): Promise<void> {
    const opener = document.activeElement as HTMLElement | null;
    const agents = (await findAgents()).filter(({ usesFolder }) => usesFolder);
    const chat = state.sessions.find(({ id }) => id === chatId);
    closeDialog();
    const overlay = createDialogOverlay();
    const box = add(overlay, 'div', 'dialog-box dialog-choice compare-dialog');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', 'Compare two agents');
    add(box, 'h3', 'dialog-choice-title', 'Compare two agents');
    add(box, 'p', 'dialog-choice-message', compareIntro(chat?.worktree?.folder || chat?.folder || getDefaultFolder()));

    const form = add(box, 'form', 'agents-form') as HTMLFormElement;
    const fields = add(form, 'div', 'compare-agents');
    const first = agents.find(({ id }) => id === engineIdOf(chatId)) ?? agents[0];
    const second = agents.find((each) => each !== first) ?? first;
    const left = addAgentField(fields, 'Left', agents, first?.id);
    const right = addAgentField(fields, 'Right', agents, second?.id);
    const same = add(form, 'p', 'agents-note', 'The same agent works on both sides, so you see two tries of it.');
    const showSame = () => { same.hidden = !left.value || left.value !== right.value; };
    form.addEventListener('change', showSame);
    showSame();
    const check = checkOf(chatId);
    if (check?.isOn) add(form, 'p', 'agents-note', `After each turn that changes a file, DRAM runs this check on both sides: ${check.command}`);
    for (const note of COMPARE_NOTES) add(form, 'p', 'agents-note', note);
    const foot = add(form, 'div', 'handover-foot');
    const status = add(foot, 'p', 'agents-status');
    status.setAttribute('role', 'alert');
    const say = (words: string, tone = '') => { status.textContent = words; status.dataset.tone = tone; };
    const buttons = add(foot, 'div', 'dialog-choice-buttons');
    const cancel = add(buttons, 'button', 'dialog-choice-button no', 'Cancel') as HTMLButtonElement;
    cancel.type = 'button';
    cancel.addEventListener('click', closeDialog);
    const start = add(buttons, 'button', 'dialog-choice-button yes', 'Make both copies') as HTMLButtonElement;
    start.type = 'submit';
    if (agents.length === 0) {
        start.disabled = true;
        say('No agent that works in a folder is ready. Add one under Agent, above the chat.', 'bad');
    }

    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (start.disabled) return;
        for (const field of [left, right, start]) field.disabled = true;
        say('Starting the agents, and making both copies. A large project takes a while.');
        try {
            const { ids, problem } = await window.dram.compare.start(chatId, left.value, right.value);
            // Closed in the meantime, so the user does not want it any more. The copies go with the chats.
            if (!box.isConnected) {
                for (const id of ids) await window.dram.chats.remove(id);
                return;
            }
            closeDialog();
            await openSides(chatId, ids);
            if (problem) showToast({ message: problem, type: 'error' });
        } catch (err) {
            for (const field of [left, right, start]) field.disabled = false;
            say(plainError(err), 'bad');
            if (!box.isConnected) showToast({ message: plainError(err), type: 'error' });
        }
    });

    // A press beside the dialog does not close it, because it may be at work.
    const handleEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') closeDialog(); };
    document.addEventListener('keydown', handleEscape);
    ensureDialogAnimations();
    setActiveDialog({ overlay, handleEscape, onClose: () => {
        (opener?.isConnected ? opener : document.querySelector<HTMLElement>('.chat-bar-compare') ?? document.getElementById('message-input'))?.focus();
    } });
    document.body.appendChild(overlay);
    left.focus();
}
