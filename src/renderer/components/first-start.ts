/**
 * The first page that a new user sees: what should DRAM talk to?
 *
 * It names no agent of its own: the list is what this computer has. It downloads nothing, asks no server and starts no
 * agent until the user presses a button. To look for more agents is a press too, because that asks the public list.
 * The user can leave at once with "Set up later". The palette opens the page again.
 */
import { plainError } from '../modules/agent-text.js';
import { refreshEngines } from '../modules/chats.js';
import { firstChoice, readyText } from '../modules/first-start-text.js';
import type { ListedEngine } from '../modules/first-start-text.js';
import { setOnboardingComplete } from '../modules/onboarding-state.js';
import { state } from '../modules/state.js';
import { addButton } from './agent-details.js';
import { showAgents } from './agents-window.js';
import { add } from './dialog-utils.js';
import { showModelServerDialog } from './model-server-dialog.js';

const SCREEN = 'setup-screen';
const LATER = 'Set up later. Press Ctrl+K and type "Agents" when you want one.';

/** `isNew` is false when the user opens the page again, and then the agent in use is chosen already. */
export async function openFirstStart(isNew = true): Promise<void> {
    const screen = document.getElementById(SCREEN);
    if (!screen?.classList.contains('hidden')) return;
    const before = document.activeElement as HTMLElement | null;
    // The page covers DRAM, so the keyboard stays out of what is behind it.
    const behind = document.getElementById('app');
    behind?.setAttribute('inert', '');
    screen.replaceChildren();
    screen.classList.remove('hidden');
    add(screen, 'div', 'setup-drag-region');
    const page = add(screen, 'div', 'first-start');
    page.setAttribute('role', 'dialog');
    page.setAttribute('aria-modal', 'true');
    page.setAttribute('aria-labelledby', 'first-start-title');
    page.tabIndex = -1;
    add(page, 'h1', 'first-start-title', 'What should DRAM talk to?').id = 'first-start-title';
    add(page, 'p', 'first-start-about', 'DRAM is the window. The agent that does the work is your choice, and you can change it for each new chat. Nothing is downloaded or started before you say so.');

    const list = add(page, 'fieldset', 'handover-kinds first-start-list');
    const found = add(page, 'p', 'agents-note');
    const more = add(page, 'div', 'agents-tools');
    const folder = add(page, 'div', 'first-start-folder');
    const status = add(page, 'p', 'agents-status');
    status.setAttribute('role', 'status');
    const buttons = add(page, 'div', 'dialog-choice-buttons');

    let chosen: string | null = null;
    /** What new chats used at the last reading. Another one now means that the user chose it in the Agents window. */
    let used: string | null | undefined;
    /** Goes up with each reading, so that a slow older answer does not replace a newer one. */
    let reading = 0;
    let isBusy = false;

    const say = (text: string, tone: '' | 'bad' = '') => {
        status.textContent = text;
        status.dataset.tone = tone;
    };

    const draw = (engines: ListedEngine[]) => {
        const ready = engines.filter(({ isAvailable }) => isAvailable);
        list.replaceChildren();
        add(list, 'legend', 'mono-label', 'On this computer');
        for (const { id, name } of ready) {
            const row = add(list, 'label', 'handover-kind');
            const input = add(row, 'input', '') as HTMLInputElement;
            Object.assign(input, { type: 'radio', name: 'first-agent', value: id, checked: id === chosen });
            input.addEventListener('change', () => { chosen = id; say(''); });
            add(add(row, 'span', 'handover-kind-words'), 'span', 'handover-kind-name', name);
        }
        list.hidden = ready.length === 0;
        found.textContent = readyText(engines);
    };

    const read = async () => {
        const mine = ++reading;
        try {
            const [{ engines }, { engineId }, { defaultFolder }] = await Promise.all([window.dram.gateway.getEngines(), window.dram.gateway.getCurrentEngine(), window.dram.chats.list()]);
            if (mine !== reading) return;
            if (used !== undefined && engineId !== used) chosen = engineId;
            used = engineId;
            chosen = firstChoice(engines, chosen, isNew ? null : engineId);
            draw(engines);
            drawFolder(defaultFolder);
        } catch (err) {
            if (mine === reading) say(plainError(err), 'bad');
        }
    };

    const drawFolder = (path: string) => {
        folder.replaceChildren();
        const words = add(folder, 'span', 'handover-kind-words');
        add(words, 'span', 'handover-kind-name', 'New chats work in this folder');
        add(words, 'span', 'agents-note', path);
        addButton(folder, 'Choose another...', 'no', async () => {
            const { canceled, filePaths } = await window.dram.dialog.showOpenDialog({ properties: ['openDirectory'] });
            if (canceled || !filePaths[0]) return;
            await window.dram.storage.set('settings.workspacePath', filePaths[0]);
            await read();
        });
    };

    const leave = async () => {
        reading++;
        await setOnboardingComplete(true);
        window.removeEventListener('dram:chat:changed', read);
        screen.classList.add('hidden');
        screen.replaceChildren();
        behind?.removeAttribute('inert');
        (before?.isConnected && before !== document.body ? before : document.getElementById('message-input'))?.focus();
    };

    const start = async () => {
        if (isBusy) return;
        if (!chosen) return say('Choose one first, or press "Set up later".', 'bad');
        isBusy = true;
        say('Starting...');
        const { success, error } = await window.dram.gateway.switchEngine(chosen).catch((err: unknown) => ({ success: false, error: plainError(err) }));
        isBusy = false;
        if (!success) return say(`It did not start, so nothing changed. ${error ?? ''}`, 'bad');
        await leave();
        if (!state.connected) void (await import('../modules/socket.js')).connect();
    };

    addButton(more, 'Find more agents...', 'no', () => showAgents());
    addButton(more, 'Add a model server...', 'no', async () => {
        const { canKeepKeys } = await window.dram.modelServers.list();
        showModelServerDialog(null, canKeepKeys, async (id, name) => {
            chosen = id;
            await refreshEngines();
            say(`${name} is added.`);
        });
    });
    addButton(buttons, isNew ? 'Set up later' : 'Close', 'no', () => { if (!isBusy) return leave(); }).title = isNew ? LATER : '';
    addButton(buttons, 'Start', 'yes', start);
    found.textContent = 'Looking at what is on this computer.';
    page.focus();
    // The Agents window and the model server dialog say so when there is something new.
    window.addEventListener('dram:chat:changed', read);
    await read();
}
