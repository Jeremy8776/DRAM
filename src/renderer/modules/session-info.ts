/**
 * What each chat's agent says about itself: its model, mode and context size.
 *
 * Invariants:
 * - It belongs to one chat and one engine. When the chat gets another engine, the old words no longer count.
 * - DRAM's own model and thinking settings are shown only for an engine that works with them.
 */
import type { SessionInfo, SessionInfoMessage } from '../../shared/types/session-info.js';
import { engineOf } from './chat-engines.js';
import { state } from './state.js';

const known = new Map<string, SessionInfoMessage>();
/** What DRAM asked of an agent, and has no answer to yet. */
const changes = new Map<string, { resolve(): void; reject(error: Error): void }>();

export const isInfoResponse = (id: unknown) => typeof id === 'string' && /^chat-(info|option|stop)-/.test(id);

/** A `session` event, or the answer to `chat.info`. */
export function receiveInfo(message: SessionInfoMessage | undefined): void {
    if (!message?.sessionKey) return;
    if (message.info) known.set(message.sessionKey, message);
    else known.delete(message.sessionKey);
    window.dispatchEvent(new CustomEvent('dram:chat:info'));
}

/** The answer to `chat.info`, `chat.setOption` or `chat.stopChild`. */
export function receiveInfoResponse({ id, ok, payload, error }: { id: string; ok: boolean; payload?: SessionInfoMessage; error?: { message?: string } }): void {
    if (ok) receiveInfo(payload);
    const change = changes.get(id);
    changes.delete(id);
    if (ok) change?.resolve();
    else change?.reject(new Error(error?.message || 'The agent gave no reason.'));
}

/** Fails with the agent's reason when it refuses. */
function ask(kind: 'option' | 'stop', method: string, params: Record<string, unknown>): Promise<void> {
    const id = `chat-${kind}-${crypto.randomUUID()}`;
    return new Promise((resolve, reject) => {
        changes.set(id, { resolve, reject });
        window.dram.socket.send({ type: 'req', id, method, params });
    });
}

/** Asks the agent to change one of its options. */
export const setOption = (chatId: string, optionId: string, value: string | boolean) => ask('option', 'chat.setOption', { sessionKey: chatId, optionId, value });

/** Asks for one subagent to stop. The others go on, and so does the agent of the chat. */
export const stopSubagent = (chatId: string, childId: string) => ask('stop', 'chat.stopChild', { sessionKey: chatId, childId });

/** The engine is not the same any more, so what it said before no longer counts. */
export function forgetInfo(engineId: string): void {
    for (const [chatId, message] of known) if (message.engineId === engineId) known.delete(chatId);
}

export function infoOf(chatId: string): SessionInfo | null {
    const message = known.get(chatId);
    return message && message.engineId === engineOf(chatId)?.id ? message.info : null;
}

/** Asks the engine what it already knows. This never opens the chat or starts an agent. */
function askInfo(): void {
    const chatId = state.currentSessionId;
    if (!engineOf(chatId)?.sendsInfo || infoOf(chatId)) return;
    window.dram.socket.send({ type: 'req', id: `chat-info-${crypto.randomUUID()}`, method: 'chat.info', params: { sessionKey: chatId } });
}

/** True when the chat's engine takes its model and thinking level from DRAM. So does a chat without a known engine. */
export function usesDramModel(chatId: string): boolean {
    const engine = engineOf(chatId);
    return !engine || Boolean(engine.usesDramModel);
}

export function contextText({ used, size }: NonNullable<SessionInfo['context']>): string {
    const count = (tokens: number) => tokens.toLocaleString('en-GB');
    return `Context: ${count(used)} of ${count(size)} tokens (${Math.round((used / size) * 100)}%)`;
}

/** What the whole chat used, in the agent's own count. It can hold more than the replies on screen add up to. */
export const totalText = (tokens: number) => `This chat so far: ${tokens.toLocaleString('en-GB')} tokens`;

/** What to show in place of DRAM's own model, or null when that one is right. */
export function agentLabel(chatId: string): { name: string; details: string } | null {
    if (usesDramModel(chatId)) return null;
    const { name } = engineOf(chatId)!;
    const info = infoOf(chatId);
    return {
        name: info?.model?.name || name,
        details: [
            info?.model ? `Model: ${info.model.name} (${name})` : `${name} has not said which model it uses.`,
            info?.mode && `Mode: ${info.mode}`,
            info?.context && contextText(info.context),
            typeof info?.totalTokens === 'number' && totalText(info.totalTokens)
        ].filter(Boolean).join('\n')
    };
}

/** `refresh` redraws what depends on the chat on screen. */
export function initSessionInfo(refresh: () => void): void {
    const follow = () => { askInfo(); refresh(); };
    window.addEventListener('dram:session:changed', follow);
    window.addEventListener('dram:chat:changed', follow);
    window.addEventListener('dram:chat:info', refresh);
    follow();
}
