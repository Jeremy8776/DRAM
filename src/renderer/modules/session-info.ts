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

export const isInfoResponse = (id: unknown) => typeof id === 'string' && id.startsWith('chat-info-');

/** A `session` event, or the answer to `chat.info`. */
export function receiveInfo(message: SessionInfoMessage | undefined): void {
    if (!message?.sessionKey) return;
    if (message.info) known.set(message.sessionKey, message);
    else known.delete(message.sessionKey);
    window.dispatchEvent(new CustomEvent('dram:chat:info'));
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

/** What to show in place of DRAM's own model, or null when that one is right. */
export function agentLabel(chatId: string): { name: string; details: string } | null {
    if (usesDramModel(chatId)) return null;
    const { name } = engineOf(chatId)!;
    const info = infoOf(chatId);
    const count = (tokens: number) => tokens.toLocaleString('en-GB');
    const { context } = info || {};
    return {
        name: info?.model?.name || name,
        details: [
            info?.model ? `Model: ${info.model.name} (${name})` : `${name} has not said which model it uses.`,
            info?.mode && `Mode: ${info.mode}`,
            context && `Context: ${count(context.used)} of ${count(context.size)} tokens (${Math.round((context.used / context.size) * 100)}%)`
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
