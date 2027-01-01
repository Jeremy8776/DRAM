/**
 * Keeps the state of every open chat, and tells the user about the ones that they are not looking at.
 *
 * Invariants:
 * - A state is worked out after everything that happens in one moment, so that the end of a turn and the error
 *   that comes with it count as one change.
 * - A notification is only for a change that the user cannot see. It goes away when they look, or when it is
 *   no longer true.
 * - What a chat was when it opened is not news.
 * - "Finished and not seen" is saved with the chat each time it changes, so it is still there after a restart.
 */
import { onActivity } from './chat-activity.js';
import { hasFailedCheck, isChecking } from './checks.js';
import { hasFailed, hasWorkingAgent, isNews, statusOf } from './chat-status.js';
import type { ChatStatus } from './chat-status.js';
import { elements } from './elements.js';
import { isShown } from './panes.js';
import { questionOf } from './questions.js';
import { state } from './state.js';
import { isWaiting } from './turns.js';

const known = new Map<string, ChatStatus>();
const told = new Set<string>();
const report = (err: any) => console.error('[Chats] Could not change a notification:', err?.message || err);

export const statusOfChat = (id: string): ChatStatus => known.get(id) ?? 'idle';

/** Another window in front counts as not looking, also when DRAM can be seen behind it. */
function isLookedAt(id: string): boolean {
    return isShown(id) && document.hasFocus() && Boolean(elements.viewChatContainer?.classList.contains('active'));
}

function forget(id: string): void {
    if (told.delete(id)) window.dram.chats.clearNotice(id).catch(report);
}

function keepUnseen(session: any): void {
    const isUnseen = Boolean(session.isUnseen);
    if (isUnseen === Boolean(session.isSavedUnseen)) return;
    session.isSavedUnseen = isUnseen;
    window.dram.chats.setUnseen(session.id, isUnseen).catch((err: any) => console.error('[Chats] Could not save that a chat was seen:', err?.message || err));
}

function look(session: any): boolean {
    const { id, messages } = session;
    const isSeen = isLookedAt(id);
    if (isSeen) session.isUnseen = false;
    keepUnseen(session);
    const status = statusOf({
        isAsked: Boolean(questionOf(id)),
        isWorking: isWaiting(id) || isChecking(id) || messages.some(({ streaming }) => streaming) || hasWorkingAgent(messages),
        hasFailed: hasFailed(messages) || hasFailedCheck(id),
        isUnseen: Boolean(session.isUnseen)
    });
    const before = known.get(id);
    known.set(id, status);
    if (isSeen || !isNews(status)) {
        forget(id);
    } else if (before && before !== status) {
        told.add(id);
        window.dram.chats.notify(id, status).catch(report);
    }
    return before !== status;
}

export function checkChats(): void {
    const changes = state.sessions.map(look);
    const closed = [...known.keys()].filter((id) => !state.sessions.some((session) => session.id === id));
    for (const id of closed) {
        known.delete(id);
        forget(id);
    }
    if (closed.length > 0 || changes.includes(true)) window.dispatchEvent(new CustomEvent('dram:chat:status'));
}

export function initChatWatch(): void {
    let isPlanned = false;
    const plan = () => {
        if (isPlanned) return;
        isPlanned = true;
        queueMicrotask(() => {
            isPlanned = false;
            checkChats();
        });
    };
    onActivity(plan);
    for (const name of ['focus', 'dram:session:changed', 'dram:chat:changed']) window.addEventListener(name, plan);
    checkChats();
}
