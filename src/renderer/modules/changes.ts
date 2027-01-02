/** Puts what a turn changed under its reply, when main has looked at the folder. */
import type { CopyNews, TurnNews } from '../../shared/types/changes.js';
import { reportedFiles } from '../../shared/changed-files.js';
import { filesText } from './changes-text.js';
import { rememberChat } from './chats.js';
import { reviewRemark } from './handover-text.js';
import { addMessageTo, updateChangesButton } from './renderer.js';
import { state } from './state.js';
import { heardFrom, WORKING } from './turns.js';

export const CHANGES_EVENT = 'dram:changes:turn';

export function noteChanges({ chatId, id, files, problem }: TurnNews): void {
    const session = state.sessions.find((each) => each.id === chatId);
    // Its tab was closed. The list of turns in the panel still has it.
    if (!session) return;
    showChanges(session, { chatId, id, files, problem });
    if (session.from?.kind !== 'review') return;
    const remark = reviewRemark({ files, problem }, Boolean(session.worktree));
    // The same reason after each turn says nothing new.
    if (remark && !(problem && session.messages.some(({ content }) => content === remark))) addMessageTo(chatId, 'note', remark);
}

function showChanges(session: any, { chatId, id, files, problem }: TurnNews): void {
    const reply = session.messages.findLast((msg) => msg.runId === id);
    // Without copies, only the agent's own report says how many there are.
    const count = problem ? reportedFiles(reply?.parts).length : files;
    if (count === 0) return;
    const changes = { id, files: count, ...(problem ? { problem } : {}) };
    if (reply) {
        reply.changes = changes;
        rememberChat(chatId);
        updateChangesButton(reply);
    } else {
        addMessageTo(chatId, 'note', `The agent said nothing, but changed ${filesText(count)}.`, { changes });
    }
    window.dispatchEvent(new CustomEvent(CHANGES_EVENT, { detail: { chatId } }));
}

/** DRAM closed during this turn, and recorded at this start what changed since the turn began. */
export function noteCut({ chatId, id, files }: TurnNews): void {
    if (!state.sessions.some((each) => each.id === chatId)) return;
    addMessageTo(chatId, 'note', `DRAM closed during the last turn. ${filesText(files)} changed between its start and now. That can include your own changes.`, { changes: { id, files } });
    window.dispatchEvent(new CustomEvent(CHANGES_EVENT, { detail: { chatId } }));
}

/** The agent gets the message only after the copy, so the chat says what it waits for. */
export const noteCopying = ({ id, isCopying }: CopyNews) => heardFrom(id, isCopying ? 'Copying the folder first, so that you can undo this turn' : WORKING);

export function initChanges(): void {
    // The frames of a reply take this same way (listeners.ts). Without it, the news overtakes the reply it is about.
    const inOrder = <News>(take: (news: News) => void) => (news: News) => { void import('./socket.js').then(() => take(news)); };
    window.dram.changes.onTurn(inOrder(noteChanges));
    window.dram.changes.onCopying(inOrder(noteCopying));
    window.dram.changes.takeCut().then((all) => all.forEach(noteCut)).catch((err) => console.error('[Changes] Could not ask for turns that were cut off:', err?.message || err));
}
