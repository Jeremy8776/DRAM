import { elements } from './elements.js';
import { state } from './state.js';
import { addMessageTo } from './renderer.js';
import { beginTurn } from './turns.js';
import { trackRun } from './chat-handler.js';
import { usesDramModel } from './session-info.js';
import { chatsToTell } from './pairs.js';
import { convertToWav } from './voice-utils.js';
import { buildOutboundMessageWithContext } from './socket.js';
import { getActiveModelInfo } from './rate-limits.js';
import { showToast } from '../components/dialog.js';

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

/**
 * Handles the recording stopped event.
 */
export async function handleRecorderStopped(params) {
    const {
        audioChunks,
        wasSpeechSubmission,
        isVoiceActive,
        audioContext,
        mediaRecorder,
        startRecording,
        showVoiceThinking
    } = params;

    if (!wasSpeechSubmission) {
        console.log('Voice Mode: Discarding silent recording (silence reset)');
        if (isVoiceActive) startRecording();
        return;
    }

    const sessionKey = state.sessionKey || 'main';

    if (audioChunks.length === 0) {
        if (isVoiceActive) startRecording();
        return;
    }

    // Process final audio segment once on stop/send.
    const recordedMimeType = mediaRecorder.mimeType || 'audio/webm';
    const audioBlob = new Blob(audioChunks, { type: recordedMimeType });

    if (elements.voiceStatusText) elements.voiceStatusText.textContent = 'Transcribing...';
    if (elements.voiceStatus) elements.voiceStatus.textContent = 'Transcribing...';

    try {
        const wavBlob = await convertToWav(audioBlob, audioContext);
        const reader = new FileReader();
        reader.onloadend = async () => {
            const result = typeof reader.result === 'string' ? reader.result : '';
            const base64data = result.includes(',') ? result.split(',')[1] : '';
            if (!base64data) {
                if (isVoiceActive) startRecording();
                return;
            }
            try {
                const sttProvider = String(await window.dram.storage.get('settings.sttProvider') || 'local')
                    .trim()
                    .toLowerCase();
                const sttModel = sttProvider === 'local'
                    ? String(await window.dram.storage.get('settings.sttLocalModel') || 'base').trim()
                    : String(await window.dram.storage.get('settings.sttModel') || 'whisper-large-v3').trim();
                const transcription = await window.dram.util.transcribeAudio(base64data, {
                    provider: sttProvider,
                    model: sttModel,
                    mimeType: 'audio/wav',
                    timeoutMs: 30000
                });
                const messageText = transcription?.success
                    ? String(transcription.transcript || '').trim()
                    : '';

                if (!messageText) {
                    const why = transcription?.success ? 'No words were heard.' : `Your voice could not be turned into words: ${transcription?.error || 'unknown reason'}`;
                    showToast({ message: `${why} Nothing was sent.`, type: transcription?.success ? 'info' : 'error' });
                    if (isVoiceActive) startRecording();
                    return;
                }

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
                showVoiceThinking();
                if (isVoiceActive) startRecording();
            } catch (err) {
                console.error('Voice Mode: Send failed', err);
                if (isVoiceActive) startRecording();
            }

            // Priority C: Notify backend that the stream is complete to clear buffers
            if (state.voiceStreamSupported === true) {
                window.dram.socket.send({
                    type: 'req',
                    id: `vstream-final-${Date.now()}`,
                    method: 'voice.stream',
                    params: {
                        sessionKey: sessionKey,
                        chunk: '',
                        isFinal: true
                    }
                });
            }
        };
        reader.readAsDataURL(wavBlob);
    } catch (err) {
        console.error('Voice Mode: Audio conversion failed', err);
        if (isVoiceActive) startRecording();
    }
}






