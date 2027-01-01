/**
 * What the interface knows about the "Done when" check of each chat. Main runs the command and decides what comes next.
 *
 * Invariant: a failure goes to the agent in the same way as a message of the user, so the chat shows all that was said.
 */
import type { ChatCheck, CheckMessage } from '../../shared/types/checks.js';
import { announceActivity } from './chat-activity.js';
import { trackRun } from './chat-handler.js';
import { engineOf } from './chat-engines.js';
import { addMessageTo } from './renderer.js';
import { state } from './state.js';
import { beginTurn } from './turns.js';

export const CHECK_EVENT = 'dram:check:changed';

const known = new Map<string, ChatCheck>();

export const checkOf = (chatId: string) => known.get(chatId)?.check ?? null;
export const resultOf = (chatId: string) => known.get(chatId)?.result ?? null;

/** The chat is not finished: the command runs, or may still come. */
export const isChecking = (chatId: string) => ['waiting', 'running', 'sent'].includes(resultOf(chatId)?.phase ?? '');
export const hasFailedCheck = (chatId: string) => ['failed', 'refused'].includes(resultOf(chatId)?.phase ?? '');

export function noteCheck(news: ChatCheck): void {
    known.set(news.chatId, news);
    const session = state.sessions.find(({ id }) => id === news.chatId);
    // The user may have looked when the agent was done, and not since.
    if (session && news.result?.phase === 'passed') session.isUnseen = true;
    announceActivity();
    window.dispatchEvent(new CustomEvent(CHECK_EVENT, { detail: { chatId: news.chatId } }));
}

/** Takes the check off the screen too. It does not stop the agent. */
export async function stopCheck(chatId: string): Promise<void> {
    await window.dram.checks?.stop(chatId).catch((err: any) => console.error('[Checks] Could not stop a check:', err?.message || err));
}

export function sendFailure({ chatId, runId, text }: CheckMessage): void {
    if (!state.sessions.some(({ id }) => id === chatId)) {
        void stopCheck(chatId);
        return;
    }
    const requestId = `send-${crypto.randomUUID()}`;
    addMessageTo(chatId, 'user', text);
    trackRun(runId, chatId);
    beginTurn({ requestId, runId, sessionId: chatId, agentName: engineOf(chatId)?.name || 'The agent' });
    window.dram.socket.send({ type: 'req', id: requestId, method: 'chat.send', params: { sessionKey: chatId, message: text, idempotencyKey: runId } });
}

export async function initChecks(): Promise<void> {
    // The frames of a reply take this same way (listeners.ts). Without it, this overtakes the reply it is about.
    const inOrder = <News>(take: (news: News) => void) => (news: News) => { void import('./socket.js').then(() => take(news)); };
    window.dram.checks.onChanged(inOrder(noteCheck));
    window.dram.checks.onMessage(inOrder(sendFailure));
    try {
        for (const each of await window.dram.checks.list()) if (!known.has(each.chatId)) noteCheck(each);
    } catch (err) {
        console.error('[Checks] Could not read the checks:', err?.message || err);
    }
}
