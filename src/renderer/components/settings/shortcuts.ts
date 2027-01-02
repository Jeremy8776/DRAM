/** Settings: every command of DRAM with its keys, which the user can change. */
import { showKeys } from '../../../shared/shortcuts.js';
import type { Shortcuts } from '../../../shared/shortcuts.js';
import { allActions, canHaveKeys } from '../../modules/actions.js';
import type { Action } from '../../modules/actions.js';
import { plainError } from '../../modules/agent-text.js';
import { OWN_COMMANDS_EVENT } from '../../modules/own-commands.js';
import { assignKeys, captureKeys, isMac } from '../../modules/shortcuts.js';
import { renderActionButton, renderSection } from '../../modules/ui-components.js';
import { YOURS_EVENT, yoursNow } from '../../modules/yours.js';
import { showToast } from '../dialog-toast.js';
import { add } from '../dialog-utils.js';
import { showConfirmDialog } from '../dialog.js';
import { renderOwnCommands } from './own-commands.js';
import { addListRow, addRowButton } from './rows.js';

const LIST = 'shortcut-list';

export const renderShortcutsTab = () => `
    <div id="tab-shortcuts" class="settings-tab-content hidden">
        ${renderOwnCommands()}
        ${renderSection({
        title: 'Shortcuts',
        subtitle: 'The keys for each command. What you change is kept in a plain file, and DRAM follows each time you save it.',
        content: `
            ${renderActionButton({ id: 'btn-shortcuts-file', label: 'Your shortcuts', description: '<span id="shortcuts-file">Not known yet</span>', actionLabel: 'Open the file' })}
            ${renderActionButton({ id: 'btn-shortcuts-reset', label: 'DRAM’s own shortcuts', description: 'Your file is put aside, not deleted.', actionLabel: 'Reset' })}
            <div id="${LIST}" class="worktree-list"></div>
        `
    })}
    </div>
`;

/** What to write when `id` gets `keys`: another command that the user gave the same keys loses them. */
export function changeFor(id: string, keys: string | null, own: Shortcuts): Shortcuts {
    const other = Object.entries(own).find(([name, its]) => keys !== null && its === keys && name !== id);
    return { ...(other ? { [other[0]]: null } : {}), [id]: keys };
}

/** Names in the file that no command has, for example after a typing mistake. */
export const unknownNames = (own: Shortcuts, actions: Pick<Action, 'id'>[]): string[] => Object.keys(own).filter((name) => !actions.some(({ id }) => id === name));

let stop: (() => void) | null = null;

const own = () => yoursNow()?.shortcuts.value ?? {};
/** Both ways of the restart command, because only one of them is there at a time. */
const OTHER_TIMES = ['safe-mode', 'leave-safe-mode'];

/** The list is drawn again, so the keyboard goes back to the same command. */
async function save(title: string, change: Shortcuts, drop: string[] = []): Promise<void> {
    try {
        await window.dram.yours.save('shortcuts', change, drop);
    } finally {
        draw(title);
    }
}

function startCapture(action: Action, place: HTMLElement): void {
    stop?.();
    draw();
    const keys = document.getElementById(`keys-${action.id}`) ?? place;
    keys.textContent = 'Press the keys...';
    keys.setAttribute('role', 'status');
    stop = captureKeys((pressed, problem) => {
        if (problem) {
            keys.textContent = problem;
            return;
        }
        stop = null;
        if (pressed === null) return draw(action.title);
        const loser = allActions().find(({ id }) => id !== action.id && assignKeys(allActions(), own()).get(id) === pressed);
        save(action.title, changeFor(action.id, pressed, own())).then(() => {
            if (loser) showToast({ message: `${showKeys(pressed, isMac())} was for "${loser.title}", which has no keys now.`, type: 'info' });
        }).catch((err) => { showToast({ message: plainError(err), type: 'error' }); });
    });
}

function addRow(list: HTMLElement, action: Action, keys: string | null, canChange: boolean): void {
    const row = addListRow(list, action.title, [action.group]);
    const shown = document.createElement('span');
    shown.id = `keys-${action.id}`;
    shown.className = 'shortcut-keys';
    shown.textContent = keys ? showKeys(keys, isMac()) : 'None';
    row.append(shown);
    if (!canChange) return;
    addRowButton(row, 'Change', action.title, async () => startCapture(action, shown));
    if (keys) addRowButton(row, 'Turn off', action.title, () => save(action.title, { [action.id]: null }));
    if (Object.hasOwn(own(), action.id)) addRowButton(row, 'DRAM’s own', action.title, () => save(action.title, {}, [action.id]));
}

function draw(focusOn = ''): void {
    const box = document.getElementById(LIST);
    const state = yoursNow()?.shortcuts;
    if (!box) return;
    box.replaceChildren();
    if (!state) {
        box.textContent = 'DRAM could not read your shortcuts, so it uses its own.';
        return;
    }
    const file = document.getElementById('shortcuts-file');
    if (file) file.textContent = state.file;
    const actions = allActions().filter(canHaveKeys);
    const unknown = unknownNames(state.value, actions).filter((name) => !OTHER_TIMES.includes(name));
    const notes = [
        state.readsFile ? '' : 'DRAM runs in safe mode, so these are its own shortcuts. Yours come back at the next normal start.',
        state.mistake ? `The file has a mistake, so the last good shortcuts stay. ${state.mistake}` : '',
        unknown.length ? `The file names commands that DRAM does not have: ${unknown.join(', ')}.` : ''
    ];
    for (const note of notes) if (note) add(box, 'p', 'saved-chat-about', note).setAttribute('role', 'alert');
    const keys = assignKeys(actions, state.value);
    const list = add(box, 'ul', 'saved-chats-list');
    for (const action of actions) addRow(list, action, keys.get(action.id) ?? null, state.readsFile && !state.mistake);
    if (focusOn) [...list.querySelectorAll('button')].find((button) => button.getAttribute('aria-label') === `Change: ${focusOn}`)?.focus();
}

async function askToReset(): Promise<void> {
    const isSure = await showConfirmDialog({
        type: 'warning', title: 'Use DRAM’s own shortcuts?', message: 'All the keys that you changed go back to how DRAM came.',
        detail: 'Your file stays beside the new one, with .old in its name. An older file with that name is replaced.', confirmText: 'Reset', cancelText: 'Keep mine'
    });
    if (!isSure) return;
    const old = await window.dram.yours.reset('shortcuts');
    showToast({ message: old ? `Your file is now ${old}.` : 'You had no shortcuts of your own.', type: 'success' });
}

export function setupShortcuts(on: (target: any, event: string, handler: (event: any) => void) => void): void {
    const press = (id: string, run: () => Promise<void>) => on(document.getElementById(id), 'click', () => {
        run().catch((err) => { showToast({ message: plainError(err), type: 'error' }); });
    });
    press('btn-shortcuts-file', () => window.dram.yours.openFile('shortcuts'));
    press('btn-shortcuts-reset', askToReset);
    const isOpen = () => Boolean(document.getElementById(LIST)?.offsetParent);
    on(document, 'settingsTabChanged', (event) => {
        // Keys that are pressed on another page are not for here.
        stop?.();
        stop = null;
        if (event.detail?.tab === 'shortcuts') draw();
    });
    for (const name of [YOURS_EVENT, OWN_COMMANDS_EVENT]) on(document, name, () => { if (isOpen() && !stop) draw(); });
}
