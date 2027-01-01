/** Spoken sentences: the sound to words, and the words to the chat. */
import { state } from './state.js';
import { addMessageTo } from './renderer.js';
import { beginTurn } from './turns.js';
import { trackRun } from './chat-handler.js';
import { usesDramModel } from './session-info.js';
import { chatsToTell } from './pairs.js';
import { wavBase64 } from './voice-utils.js';
import { buildOutboundMessageWithContext } from './socket.js';
import { getActiveModelInfo } from './rate-limits.js';

function mapReasoningSettingToThinkingLevel(rawValue: unknown) {
    const value = String(rawValue || '').trim().toLowerCase();
    if (value === '1') return 'low';
    if (value === '2') return 'medium';
    if (value === '3') return 'high';
    if (value === 'low' || value === 'off' || value === 'none' || value === 'false' || value === 'minimal') return 'low';
    if (value === 'medium' || value === 'balanced' || value === 'normal') return 'medium';
    if (value === 'high' || value === 'deep' || value === 'xhigh') return 'high';
    return 'medium';
}

function resolveThinkingForModel(modelId: string, rawReasoningSetting: unknown) {
    const normalizedModel = String(modelId || '').trim().toLowerCase();
    if (normalizedModel.includes('gpt-5.2-chat')) return 'medium';
    return mapReasoningSettingToThinkingLevel(rawReasoningSetting);
}

/** How the user chose to turn speech into words. */
export async function speechChoice() {
    const stored = async (key: string, other: string) => String(await window.dram.storage.get(key) || other).trim();
    const provider = (await stored('settings.sttProvider', 'local')).toLowerCase();
    const model = provider === 'local' ? await stored('settings.sttLocalModel', 'base') : await stored('settings.sttModel', 'whisper-large-v3');
    return { provider, model };
}

/** The words in these samples. Rejects with the reason when there can be none. */
export async function wordsIn(samples: Float32Array, { draft = false } = {}): Promise<string> {
    const result = await window.dram.util.transcribeAudio(wavBase64(samples), { ...await speechChoice(), mimeType: 'audio/wav', timeoutMs: 30000, draft });
    if (!result?.success) throw new Error(result?.error || 'unknown reason');
    return String(result.transcript || '').trim();
}

/** Sends spoken words as a message of the user, to this chat and to the one that it is compared with. */
export async function sendSpoken(messageText: string) {
    const sessionKey = state.sessionKey || 'main';
    const chatIds = chatsToTell(sessionKey);
    for (const chatId of chatIds) addMessageTo(chatId, 'user', messageText);
    const outboundMessage = await buildOutboundMessageWithContext(messageText);
    const activeModelInfo = getActiveModelInfo();
    const activeModelId = activeModelInfo.id || state.currentActiveModelId || state.model || '';
    const reasoningSetting = await window.dram.storage.get('settings.thinkLevel').catch(() => 'medium');
    const thinkingLevel = resolveThinkingForModel(activeModelId, reasoningSetting);
    if (usesDramModel(sessionKey)) {
        window.dram.socket.send({ type: 'req', id: `voice-think-${Date.now()}`, method: 'sessions.patch', params: { key: sessionKey, thinkingLevel } });
    }

    for (const chatId of chatIds) {
        const requestId = `voice-${crypto.randomUUID()}`;
        trackRun(requestId, chatId);
        beginTurn({ requestId, runId: requestId, sessionId: chatId, agentName: 'Assistant' });
        window.dram.socket.send({
            type: 'req',
            id: requestId,
            method: 'chat.send',
            params: {
                sessionKey: chatId,
                message: outboundMessage,
                idempotencyKey: requestId,
                thinking: thinkingLevel
            }
        });
    }
}
