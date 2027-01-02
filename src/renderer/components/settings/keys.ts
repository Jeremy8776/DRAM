/**
 * Settings: the user's saved keys, each kept once, and who gets them: tool servers and agents. No value comes back from
 * the main process. One that is typed here goes there once, and is then taken out of the form.
 */
import type { KeyHolder, KeyOverview, SavedKey } from '../../../shared/types/keys.js';
import { plainError } from '../../modules/agent-text.js';
import { renderActionButton, renderSection } from '../../modules/ui-components.js';
import { closeDialog } from '../dialog-state.js';
import { showToast } from '../dialog-toast.js';
import { add } from '../dialog-utils.js';
import { showConfirmDialog } from '../dialog.js';
import { addField, addInput, addOption, createFormDialog } from '../form-dialog.js';
import { addListRow, addRowButton } from './rows.js';

const ADD_BUTTON = 'btn-add-key';
const LIST = 'key-list';
const OPEN_CHATS = 'A chat that is open keeps what it has.';
const api = () => window.dram.keys;

export const renderKeys = () => renderSection({
    title: 'Your keys',
    subtitle: 'Each key is kept once, encrypted on this computer. A tool server or an agent gets it only after your yes.',
    content: `
        ${renderActionButton({ id: ADD_BUTTON, label: 'Add a key', description: 'For a service that an agent or a tool needs. DRAM never shows it again.', actionLabel: 'Add...' })}
        <div id="${LIST}" class="worktree-list"></div>
    `
});

export function keyText({ isSaved, usedBy, givenTo }: Pick<SavedKey, 'isSaved' | 'usedBy' | 'givenTo'>): string {
    const saved = isSaved ? 'Saved, encrypted' : 'Not saved. DRAM asks for it when a chat needs it';
    const nobody = usedBy.length + givenTo.length === 0;
    return [saved, ...(usedBy.length > 0 ? [`Used by the tool ${usedBy.length === 1 ? 'server' : 'servers'} ${usedBy.join(', ')}`] : []), ...(nobody ? ['Nobody gets it'] : [])].join(' · ');
}

export const holderText = ({ variable, needsRestart }: Pick<KeyHolder, 'variable' | 'needsRestart'>): string =>
    `Gets it as ${variable}${needsRestart ? ', when it starts again' : ''}`;

export const othersText = (others: string[]): string => (others.length === 0 ? '' : `${others.join(', ')} ${others.length === 1 ? 'keeps its' : 'keep their'} own keys.`);

/** The list is drawn again after each change, so the button that was pressed is gone. */
async function change(run: () => Promise<unknown>): Promise<void> {
    try {
        await run();
    } finally {
        await showKeys();
        document.getElementById(ADD_BUTTON)?.focus();
    }
}

function startAdding(): void {
    const { box, form, open } = createFormDialog('Add a key', 'DRAM keeps it encrypted on this computer. Nobody gets it before you say so.');
    const name = addInput(form, 'Name', 'Letters, digits and _. Most programs look for a name such as SERVICE_API_KEY.', '', 'SERVICE_API_KEY');
    const key = addInput(form, 'Key', '', '', '');
    key.type = 'password';
    const { next, say } = open('Save', name, () => { key.value = ''; });
    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (!name.value.trim() || !key.value.trim()) return say('Type a name and the key.', 'bad');
        next.disabled = true;
        try {
            await api().add(name.value, key.value);
            if (box.isConnected) closeDialog();
            showToast({ message: `${name.value.trim()} is saved. Press "Give to an agent" to use it.`, type: 'success' });
            await showKeys();
        } catch (err) {
            say(plainError(err), 'bad');
        } finally {
            next.disabled = false;
        }
    });
}

function startGiving(key: string, agents: KeyOverview['agents']): void {
    const { form, open } = createFormDialog(`Give ${key} to an agent`, 'DRAM puts the key in an environment variable when it starts the agent. The documents of the agent say which name it looks for.');
    const agent = addField<HTMLSelectElement>(form, 'select', 'Agent', '');
    for (const { id, name } of agents) addOption(agent, id, name);
    const variable = addInput(form, 'Variable', '', key, 'SERVICE_API_KEY');
    open('Next', agent, () => { });
    form.addEventListener('submit', (event) => {
        event.preventDefault();
        const [engineId, name] = [agent.value, variable.value.trim()];
        // The main process asks for the yes, in a dialog of its own.
        closeDialog();
        change(() => api().give(key, engineId, name)).catch((err) => showToast({ message: plainError(err), type: 'error' }));
    });
}

async function askToForget({ name, usedBy, givenTo }: SavedKey): Promise<void> {
    const users = [...usedBy, ...givenTo.map((holder) => holder.name)];
    const isSure = await showConfirmDialog({
        type: 'danger', title: `Delete the key ${name}?`,
        message: `${users.length ? `${users.join(', ')} ${users.length === 1 ? 'does' : 'do'} not get it any more.` : 'Nobody gets it now.'} ${OPEN_CHATS}`,
        detail: 'The key itself still works where you got it. Turn it off there if someone else may have it.',
        confirmText: 'Delete', cancelText: 'Keep'
    });
    if (isSure) await change(() => api().forget(name));
}

async function askToRestart({ engineId, name }: KeyHolder): Promise<void> {
    const isSure = await showConfirmDialog({
        type: 'warning', title: `Start ${name} again?`,
        message: 'Your chats with it stay. Each one is opened again with its next message. An agent that cannot open a chat again says so there.',
        confirmText: 'Start it again', cancelText: 'Not now'
    });
    if (isSure) await change(() => api().restart(engineId));
}

function draw(box: HTMLElement, { keys, agents, others, canKeep }: KeyOverview): void {
    box.replaceChildren();
    if (!canKeep) add(box, 'p', 'saved-chat-about', 'This computer cannot encrypt now, so DRAM keeps no keys.');
    else if (keys.length === 0) add(box, 'p', 'saved-chat-about', 'There are no keys yet.');
    const list = add(box, 'ul', 'saved-chats-list');
    for (const key of keys) {
        const row = addListRow(list, key.name, [keyText(key)]);
        if (key.isSaved && agents.length > 0) addRowButton(row, 'Give to an agent...', key.name, async () => startGiving(key.name, agents));
        if (canKeep) addRowButton(row, key.isSaved ? 'Replace' : 'Save it now', key.name, () => change(() => api().replace(key.name)));
        if (key.isSaved) addRowButton(row, 'Delete', key.name, () => askToForget(key));
        for (const holder of key.givenTo) {
            const about = `${key.name}, ${holder.name}`;
            const given = addListRow(list, holder.name, [holderText(holder)]);
            given.classList.add('key-holder');
            if (holder.needsRestart) addRowButton(given, 'Start it again...', about, () => askToRestart(holder));
            addRowButton(given, 'Take back', about, () => change(() => api().takeBack(key.name, holder.engineId, holder.variable)));
        }
    }
    const note = othersText(others);
    if (note) add(box, 'p', 'saved-chat-about', note);
}

let drawn = '';

async function showKeys(): Promise<void> {
    const box = document.getElementById(LIST);
    if (!box) return;
    try {
        const overview = await api().list();
        // The same again would take away the button that the user is about to press.
        const now = JSON.stringify(overview);
        if (now !== drawn || !box.hasChildNodes()) draw(box, overview);
        drawn = now;
    } catch (err) {
        drawn = '';
        box.textContent = plainError(err);
    }
}

export function setupKeys(on: (target: any, event: string, handler: (event: any) => void) => void): void {
    on(document.getElementById(ADD_BUTTON), 'click', startAdding);
    on(document, 'settingsTabChanged', (event) => { if (event.detail?.tab === 'brain') void showKeys(); });
    // A tool server that was added or changed can name a key.
    on(window, 'dram:keys:changed', () => void showKeys());
    on(window, 'focus', () => { if (document.getElementById(LIST)?.offsetParent) void showKeys(); });
}
