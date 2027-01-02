/**
 * Knows which chats are waiting for a reply, and shows it in the chats on screen.
 *
 * Invariants:
 * - A turn belongs to one chat. What happens in it never changes what another chat shows.
 * - A turn ends when its engine says so, when the user stops it, or when the connection is lost. Time alone
 *   never ends one, because an agent may work for an hour. A long silence is only reported.
 */
import { announceActivity } from './chat-activity.js';
import { shownPanes } from './panes.js';
import { hideTypingIndicator, showTypingIndicator, updateTypingStatus } from './renderer.js';

interface Turn {
    requestId: string;
    runId: string;
    sessionId: string;
    agentName: string;
    status: string;
    isFallback: boolean;
    silence?: ReturnType<typeof setTimeout>;
}

const SILENCE_MS = 5 * 60 * 1000;
export const WORKING = 'Working';
const SILENT = 'Nothing heard for 5 minutes, still waiting';

let turns: Turn[] = [];

/** How long each chat waited for its agent. `since` is set while it waits. */
const times = new Map<string, { done: number; since: number | null }>();

/** In milliseconds, without the wait that goes on now. Null when DRAM has seen no turn end here. */
export const workedFor = (sessionId: string): number | null => times.get(sessionId)?.done || null;

function startClock(sessionId: string): void {
    const time = times.get(sessionId) ?? { done: 0, since: null };
    time.since ??= performance.now();
    times.set(sessionId, time);
}

function stopClock(sessionId: string): void {
    const time = times.get(sessionId);
    // A second message can still wait.
    if (!time || time.since === null || isWaiting(sessionId)) return;
    time.done += performance.now() - time.since;
    time.since = null;
}

const find = (id: string) => (id ? turns.find(({ requestId, runId }) => id === requestId || id === runId) : undefined);

/** Shows the indicator when a chat on screen waits for a reply, and hides it when it does not. */
export function showTurn(): void {
    for (const { chatId } of shownPanes()) {
        const turn = turns.find(({ sessionId }) => sessionId === chatId);
        if (!turn) {
            hideTypingIndicator(chatId);
            continue;
        }
        showTypingIndicator(turn.agentName, chatId);
        updateTypingStatus(turn.status, turn.isFallback, chatId);
    }
}

function setStatus(turn: Turn, status: string, isFallback = false): void {
    Object.assign(turn, { status, isFallback });
    showTurn();
}

function listen(turn: Turn): void {
    clearTimeout(turn.silence);
    turn.silence = setTimeout(() => setStatus(turn, SILENT), SILENCE_MS);
}

/** `runId` is the id that the engine is asked to use for its events. */
export function beginTurn(turn: Pick<Turn, 'requestId' | 'runId' | 'sessionId' | 'agentName'>): void {
    const added = { ...turn, status: WORKING, isFallback: false };
    turns.push(added);
    startClock(added.sessionId);
    listen(added);
    showTurn();
    announceActivity();
}

/** The engine took the request, and may have picked its own id for the run. */
export function confirmTurn(requestId: string, runId: string): void {
    const turn = find(requestId);
    if (turn && runId) turn.runId = runId;
}

/** Something came in for this run. Gives it a new status when there is one. */
export function heardFrom(id: string, status = '', isFallback = false): void {
    const turn = find(id);
    if (!turn) return;
    listen(turn);
    if (status || turn.status === SILENT) setStatus(turn, status || WORKING, isFallback);
}

/** Returns the turn that ended, or undefined when nobody waited for it. */
export function endTurn(id: string): Turn | undefined {
    const ended = find(id);
    if (ended) endWhere((turn) => turn === ended);
    return ended;
}

/** For an engine that does not say which run failed: the one that waited longest in this chat. */
export const endFirstTurn = (sessionId: string): Turn | undefined => endTurn(turns.find((turn) => turn.sessionId === sessionId)?.requestId ?? '');

export const isWaiting = (sessionId: string) => turns.some((turn) => turn.sessionId === sessionId);

/** The chat that waits for this request or run. */
export const chatOfTurn = (id: string) => find(id)?.sessionId;

/** Ends every turn of the chats that match, or of all chats. Returns the chats that were waiting. */
export function endTurns(matches: (sessionId: string) => boolean = () => true): string[] {
    const ended = endWhere((turn) => matches(turn.sessionId));
    return [...new Set(ended.map((turn) => turn.sessionId))];
}

function endWhere(matches: (turn: Turn) => boolean): Turn[] {
    const ended = turns.filter(matches);
    for (const turn of ended) clearTimeout(turn.silence);
    turns = turns.filter((turn) => !ended.includes(turn));
    for (const turn of ended) stopClock(turn.sessionId);
    showTurn();
    if (ended.length > 0) announceActivity();
    return ended;
}
