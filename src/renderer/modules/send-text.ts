/** Sends a text in a chat that need not be on screen. The chat shows it, word for word, as a message of the user. */
import type { ChatMessage } from '../../shared/types/chat.js';
import { trackRun } from './chat-handler.js';
import { engineOf } from './chat-engines.js';
import { addMessageTo } from './renderer.js';
import { beginTurn } from './turns.js';

export function sendText(chatId: string, text: string, byDram: ChatMessage['byDram'], runId = `dram-${crypto.randomUUID()}`): void {
    const requestId = `send-${crypto.randomUUID()}`;
    addMessageTo(chatId, 'user', text, { meta: { byDram } });
    trackRun(runId, chatId);
    beginTurn({ requestId, runId, sessionId: chatId, agentName: engineOf(chatId)?.name || 'The agent' });
    window.dram.socket.send({ type: 'req', id: requestId, method: 'chat.send', params: { sessionKey: chatId, message: text, idempotencyKey: runId } });
}
