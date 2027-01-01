/** An ACP engine with a fake agent, and the interface that listens to it. No window: see fake-page.mjs. */
import assert from 'node:assert/strict';
import { register } from 'node:module';

import { Node } from './fake-page.mjs';
import { setup } from './acp-chat.mjs';
import { hasWork } from '../../runtime/shared/message-parts.js';

register('./app-paths.mjs', import.meta.url);
Object.assign(globalThis.window, { dram: { socket: { send() { } }, util: {}, storage: { get: async () => null } }, dispatchEvent() { } });
globalThis.CustomEvent ??= class { };
const { elements } = await import('../../runtime/renderer/modules/elements.js');
const { state } = await import('../../runtime/renderer/modules/state.js');
const { handleAgentEvent, handleChatEvent } = await import('../../runtime/renderer/modules/chat-handler.js');
const { expectHistory, showHistory } = await import('../../runtime/renderer/modules/chat-history.js');
const { rowBody, rowLabel } = await import('../../runtime/renderer/modules/row-text.js');

export const page = { elements, state, handleAgentEvent, handleChatEvent, expectHistory, showHistory, rowBody, rowLabel };

/** An agent with the interface behind it. The chat is `main`. */
export function chatWith(t, options) {
    elements.messages = new Node();
    Object.assign(state, { connected: true, sessions: [{ id: 'main', name: 'main', messages: [], localProviderRequests: {} }], currentSessionId: 'main', sessionKey: 'main' });
    const agent = setup(t, {
        ...options,
        onSend: (channel, { event, payload }) => { if (event === 'chat') handleChatEvent(payload); else if (event === 'agent') handleAgentEvent(payload); }
    });
    const shown = () => state.sessions[0].messages;
    const history = async () => (await agent.request('chat.history', { sessionKey: 'main' })).data.messages;
    /** Both sides have the same record. */
    const same = async () => assert.deepEqual(shown().filter(({ role }) => role === 'assistant').map(({ parts }) => (hasWork(parts) ? parts : undefined)),
        (await history()).filter(({ role }) => role === 'assistant').map(({ parts }) => parts));
    return { ...agent, shown, history, same };
}
