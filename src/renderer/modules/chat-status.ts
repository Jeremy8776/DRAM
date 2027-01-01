/**
 * Works out the one state of a chat, and which chats come first. Pure.
 *
 * Invariants:
 * - Every engine gives at least working, failed and finished, because DRAM sees those itself.
 * - A chat that failed stays so until something else is said in it. Looking at it does not mend it.
 * - Chats with the same state keep the order of the tabs, so that the list does not jump about.
 */
import { isAtWork } from '../../shared/message-parts.js';
import type { MessagePart } from '../../shared/types/message-parts.js';

export type ChatStatus = 'blocked' | 'failed' | 'finished' | 'working' | 'idle';

export interface ChatFacts {
    /** A question to the user is open. */
    isAsked: boolean;
    isWorking: boolean;
    /** The last thing said, apart from DRAM's own remarks, is an error. Or the check after the turn failed. */
    hasFailed: boolean;
    /** Something finished while the user looked at something else. */
    isUnseen: boolean;
}

const ORDER: ChatStatus[] = ['blocked', 'failed', 'finished', 'working', 'idle'];

export const STATUS_TEXT: Record<ChatStatus, string> = {
    blocked: 'Waits for your answer',
    failed: 'Failed',
    finished: 'Finished',
    working: 'Working',
    idle: ''
};

export function statusOf({ isAsked, isWorking, hasFailed, isUnseen }: ChatFacts): ChatStatus {
    if (isAsked) return 'blocked';
    if (isWorking) return 'working';
    if (hasFailed) return 'failed';
    return isUnseen ? 'finished' : 'idle';
}

export function hasFailed(messages: { role: string; meta?: { failed?: boolean } }[]): boolean {
    const last = messages.filter(({ role }) => role === 'user' || role === 'assistant').at(-1);
    return last?.role === 'assistant' && Boolean(last.meta?.failed);
}

/** A subagent can work on after the turn of its chat. */
export const hasWorkingAgent = (messages: { parts?: MessagePart[] }[]): boolean => messages.some(({ parts }) => parts?.some((part) => part.type === 'agent' && isAtWork(part)));

/** The chat can go on only when the user does something. */
export const needsUser = (status: ChatStatus) => status === 'blocked' || status === 'failed';

/** Worth telling to a user who looks at something else. */
export const isNews = (status: ChatStatus): status is 'blocked' | 'failed' | 'finished' => needsUser(status) || status === 'finished';

export function sortByNeed<T extends { status: ChatStatus }>(chats: T[]): T[] {
    return ORDER.flatMap((status) => chats.filter((chat) => chat.status === status));
}
