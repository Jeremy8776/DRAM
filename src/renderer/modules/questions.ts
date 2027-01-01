/**
 * The questions that wait for the user, each in the chat that asks.
 *
 * Invariants:
 * - Every question gets one answer. Closing its chat answers "no".
 * - A question for a chat that is not open is answered "no" at once, because nobody could see it.
 */
import type { Choice } from '../components/dialog-choice.js';
import { announceActivity } from './chat-activity.js';
import { state } from './state.js';

export interface ChatQuestion {
    requestId: string;
    /** The chat that asks. */
    sessionKey: string;
    kind: 'choice' | 'secret';
    title: string;
    message: string;
    detail?: string;
    raw?: string;
    rawLabel?: string;
    choices?: Choice[];
    confirmText?: string;
}

let open: ChatQuestion[] = [];

/** The one to answer first. */
export const questionOf = (chatId: string) => open.find(({ sessionKey }) => sessionKey === chatId);

function respond(requestId: string, value: string | null): void {
    window.dram.util.respondPrompt({ requestId, value, cancelled: value === null })
        .catch((err: any) => console.error('[Questions] An answer did not arrive:', err?.message || err));
}

export function addQuestion(question: ChatQuestion): void {
    if (!state.sessions.some(({ id }) => id === question.sessionKey)) {
        respond(question.requestId, null);
        return;
    }
    open.push(question);
    announceActivity();
}

/** Returns false when the question is not one of these. */
export function withdrawQuestion(requestId: string): boolean {
    const isOpen = open.some((question) => question.requestId === requestId);
    open = open.filter((question) => question.requestId !== requestId);
    if (isOpen) announceActivity();
    return isOpen;
}

/** Null is no answer, which counts as "no". */
export function answerQuestion(requestId: string, value: string | null): void {
    if (withdrawQuestion(requestId)) respond(requestId, value);
}

export function dropQuestions(chatId: string): void {
    for (const { requestId } of open.filter(({ sessionKey }) => sessionKey === chatId)) answerQuestion(requestId, null);
}
