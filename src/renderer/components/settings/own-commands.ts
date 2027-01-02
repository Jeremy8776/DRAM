/** Settings: the commands that the user wrote. They stand above the list of all keys. */
import type { OwnCommandEntry } from '../../../shared/types/own-commands.js';
import { plainError } from '../../modules/agent-text.js';
import { missingIn, OWN_COMMANDS_EVENT, ownCommandsNow, runOwnCommand, takeCommands } from '../../modules/own-commands.js';
import { renderActionButton, renderSection } from '../../modules/ui-components.js';
import { showToast } from '../dialog-toast.js';
import { add } from '../dialog-utils.js';
import { showConfirmDialog } from '../dialog.js';
import { addListRow, addRowButton } from './rows.js';

const LIST = 'own-command-list';
const MAX_SHOWN = 120;

export const renderOwnCommands = () => renderSection({
    title: 'Your commands',
    subtitle: 'A command of your own puts a text in the message box, or runs commands of DRAM one after the other. It never sends. Each is a plain file.',
    content: `
        ${renderActionButton({ id: 'btn-command-folder', label: 'Your commands', description: '<span id="command-folder">Not known yet</span>', actionLabel: 'Open the folder' })}
        ${renderActionButton({ id: 'btn-command-new', label: 'New command', description: 'Makes a small example and opens it. Change it and save.', actionLabel: 'Make one' })}
        <div id="${LIST}" class="worktree-list"></div>
    `
});

/** What the list says about a command, one line each. */
export function commandLines({ command, mistake }: OwnCommandEntry, missing: string[]): string[] {
    const text = command?.text?.replace(/\s+/g, ' ') ?? '';
    return [
        command?.run.length ? `Runs ${command.run.join(', ')}` : '',
        text && `Writes: ${text.length > MAX_SHOWN ? `${text.slice(0, MAX_SHOWN)}...` : text}`,
        missing.length ? `It cannot be used now, because DRAM does not have: ${missing.join(', ')}.` : '',
        mistake ? `${command ? 'The file has a mistake, so the last good one stays until DRAM closes.' : 'Cannot be used.'} ${mistake}` : ''
    ].filter(Boolean);
}

async function askToRemove(id: string, title: string): Promise<void> {
    const isSure = await showConfirmDialog({
        type: 'warning', title: `Remove “${title}”?`, message: 'Its file goes to the bin of this computer, so you can get it back.', confirmText: 'Remove', cancelText: 'Keep it'
    });
    if (isSure) await window.dram.ownCommands.remove(id);
}

function draw(): void {
    const box = document.getElementById(LIST);
    if (!box) return;
    const now = ownCommandsNow();
    const pressed = (document.activeElement as HTMLElement | null)?.closest(`#${LIST} button`)?.getAttribute('aria-label');
    box.replaceChildren();
    if (!now) {
        box.textContent = 'DRAM could not read your commands.';
        return;
    }
    document.getElementById('command-folder')!.textContent = now.folder;
    (document.getElementById('btn-command-new') as HTMLButtonElement).disabled = !now.readsFolder;
    if (!now.readsFolder || !now.commands.length) {
        add(box, 'p', 'saved-chat-about', now.readsFolder ? 'You have no commands yet.' : 'DRAM runs in safe mode, so your commands are left out. They come back at the next normal start.');
        return;
    }
    const list = add(box, 'ul', 'saved-chats-list');
    for (const entry of now.commands) {
        const { id, command } = entry;
        const title = command?.title ?? `${id}.md`;
        const missing = command ? missingIn(command) : [];
        const row = addListRow(list, title, commandLines(entry, missing));
        row.classList.add('theme-row');
        if (command && !missing.length) addRowButton(row, 'Run', title, () => runOwnCommand(command));
        addRowButton(row, 'Open the file', title, () => window.dram.ownCommands.openFile(id));
        addRowButton(row, 'Remove', title, () => askToRemove(id, title));
    }
    // Someone who uses the keyboard stays at the same button.
    if (pressed) [...list.querySelectorAll('button')].find((button) => button.getAttribute('aria-label') === pressed)?.focus();
}

export function setupOwnCommands(on: (target: any, event: string, handler: (event: any) => void) => void): void {
    const tell = (err: unknown) => { showToast({ message: plainError(err), type: 'error' }); };
    on(document.getElementById('btn-command-folder'), 'click', () => { window.dram.ownCommands.openFolder().catch(tell); });
    on(document.getElementById('btn-command-new'), 'click', () => { window.dram.ownCommands.make().catch(tell); });
    on(document, 'settingsTabChanged', (event) => {
        if (event.detail?.tab !== 'shortcuts') return;
        draw();
        window.dram.ownCommands.list().then(takeCommands).catch(tell);
    });
    on(document, OWN_COMMANDS_EVENT, draw);
}
