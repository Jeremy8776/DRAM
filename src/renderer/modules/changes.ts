/** Puts what a turn changed under its reply, when main has looked at the folder. */
import type { TurnNews } from '../../shared/types/changes.js';
import { filesText, reportedFiles } from './changes-text.js';
import { rememberChat } from './chats.js';
import { addMessageTo, updateChangesButton } from './renderer.js';
import { state } from './state.js';

export const CHANGES_EVENT = 'dram:changes:turn';

export function noteChanges({ chatId, id, files, problem }: TurnNews): void {
    const session = state.sessions.find((each) => each.id === chatId);
    // Its tab was closed. The list of turns in the panel still has it.
    if (!session) return;
    const reply = session.messages.findLast((msg) => msg.runId === id);
    // Without copies, only the agent's own report says how many there are.
    const count = problem ? reportedFiles(reply?.parts).length : files;
    if (count === 0) return;
    const changes = { id, files: count, ...(problem ? { problem } : {}) };
    if (reply) {
        reply.changes = changes;
        rememberChat(chatId);
        if (chatId === state.currentSessionId) updateChangesButton(reply);
    } else {
        addMessageTo(chatId, 'note', `The agent said nothing, but changed ${filesText(count)}.`, { changes });
    }
    window.dispatchEvent(new CustomEvent(CHANGES_EVENT, { detail: { chatId } }));
}

export function initChanges(): void {
    // The frames of a reply take this same way (listeners.ts). Without it, the news overtakes the reply it is about.
    window.dram.changes.onTurn((news) => { void import('./socket.js').then(() => noteChanges(news)); });
}
