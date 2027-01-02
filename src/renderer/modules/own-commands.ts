/**
 * The commands that the user wrote, in the one list of commands.
 *
 * Invariant: a command only writes in the message box and runs commands that DRAM has. It never sends.
 */
import type { OwnCommand, OwnCommandEntry, OwnCommandOverview } from '../../shared/types/own-commands.js';
import { showToast } from '../components/dialog-toast.js';
import { putInMessage } from '../components/message-box.js';
import { allActions, isReady, registerActions } from './actions.js';
import { elements } from './elements.js';
import { isCovered } from './shortcuts.js';
import { showChat } from './side-panels.js';

export const OWN_COMMANDS_EVENT = 'dram:own-commands:changed';
let now: OwnCommandOverview | null = null;
/** What main said last, or null before its first answer. */
export const ownCommandsNow = (): OwnCommandOverview | null => now;

const find = (name: string) => allActions().find(({ id }) => id === name);

/** The names in `run` that no command has now. */
export const missingIn = ({ run }: Pick<OwnCommand, 'run'>): string[] => run.filter((name) => !find(name));

export async function runOwnCommand({ title, run, text }: OwnCommand): Promise<void> {
    for (const name of run) {
        // Looked up when it is due, because the one before can change what there is.
        const action = find(name);
        if (!action || !isReady(action)) throw new Error(`“${title}” stopped, because ${action ? `“${action.title}”` : `"${name}"`} cannot be used now.`);
        await action.run();
    }
    if (!text) return;
    showChat();
    putInMessage(text, `“${title}” added its text to your message.`);
    if (!isCovered()) elements.messageInput?.focus();
}

/** Told once, when it happens. Settings keeps showing it. */
function tell(entries: OwnCommandEntry[], before: OwnCommandEntry[]): void {
    for (const { id, mistake } of entries) {
        if (!mistake || before.find((entry) => entry.id === id)?.mistake === mistake) continue;
        showToast({ id: `mistake-command-${id}`, message: `Your command ${id}.md has a mistake. ${mistake}`, type: 'warning', duration: 10_000 });
    }
}

export function takeCommands(overview: OwnCommandOverview): void {
    const before = now?.commands ?? [];
    now = overview;
    tell(overview.commands, before);
    document.dispatchEvent(new CustomEvent(OWN_COMMANDS_EVENT));
}

export async function initOwnCommands(): Promise<void> {
    registerActions('own-commands', () => (now?.commands ?? []).flatMap(({ id, command }) => (command ? [{
        id: `command-${id}`,
        title: command.title,
        group: 'Yours',
        words: command.words,
        isReady: () => !missingIn(command).length && (!command.run.length || isReady(find(command.run[0])!)),
        run: () => runOwnCommand(command)
    }] : [])));
    window.dram.ownCommands.onChanged(takeCommands);
    try {
        takeCommands(await window.dram.ownCommands.list());
    } catch (err) {
        console.error('Your own commands cannot be read:', err);
    }
}
