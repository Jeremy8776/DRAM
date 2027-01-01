/**
 * DRAM Chat Event Handler
 * Processes streaming chunks, tool calls, and lifecycle events.
 */
import { state } from './state.js';
import { elements } from './elements.js';
import {
    updateMessageElement,
    addMessageTo,
    updateTypingWorklog,
    renderMessage,
    updateThinkingDrawer,
    hideThinkingDrawer
} from './renderer.js';
import { calculateCost, addSystemMessage, translateGatewayError } from './utils.js';
import { resetTtsBuffer, processTtsStreaming } from './tts-handler.js';
import { extractCanvasPayloadFromMessage, buildCanvasPreviewMessage, maybeRenderAssistantCanvas } from './chat-canvas.js';
import { rememberChat } from './chats.js';
import { usesDramModel } from './session-info.js';
import { endTurn, heardFrom } from './turns.js';
import { resolveKnownSessionId, getAssistantProgressLabel, isLocalModelIdentifier } from './agent-utils.js';

// Track which runId belongs to which sessionKey
export const runToSession = new Map();
// Track active runs to correlate events
export const activeRuns = new Map();
const MAX_ACTIVE_RUNS = 100;

/**
 * Track an active chat run to correlate events.
 */
export function trackRun(runId, sessionKey = null) {
    if (!runId) return;
    if (activeRuns.size >= MAX_ACTIVE_RUNS) {
        const oldestKey = activeRuns.keys().next().value;
        activeRuns.delete(oldestKey);
        runToSession.delete(oldestKey);
    }
    activeRuns.set(runId, { startedAt: Date.now() });
    const existing = resolveKnownSessionId(runToSession.get(runId));
    if (existing) return;
    const resolved = resolveKnownSessionId(sessionKey);
    if (resolved) {
        runToSession.set(runId, resolved);
    }
}

// Track thinking content for current run
const thinkingBuffer = new Map();
const worklogBuffer = new Map();
const worklogLastEntry = new Map();
const MAX_WORKLOG_CHARS = 16000;
// The message that each run writes to. The user may send another one below it while it still grows.
const replies = new Map();

function isVoiceModeActive() {
    return document.body.classList.contains('voice-active');
}

/** Null when the event names a chat that is not open, so that its text never lands in another chat. */
function getRunSessionId(runId, payloadSessionKey = null) {
    const key = runToSession.get(runId) || payloadSessionKey;
    if (!key) return state.currentSessionId;
    return resolveKnownSessionId(key) || resolveKnownSessionId(payloadSessionKey);
}

function isCurrentVisibleSession(sessionId) {
    return sessionId === state.currentSessionId;
}

function trimWorklog(text) {
    const value = String(text || '');
    if (value.length <= MAX_WORKLOG_CHARS) return value;
    return value.slice(value.length - MAX_WORKLOG_CHARS);
}

function setRunWorklog(runId, nextText, sessionId = null) {
    if (!runId) return;
    worklogBuffer.set(runId, trimWorklog(nextText));
    if (!isVoiceModeActive() && isCurrentVisibleSession(sessionId || getRunSessionId(runId))) {
        updateTypingWorklog(worklogBuffer.get(runId));
    }
}

function appendRunWorklog(runId, chunk, sessionId = null) {
    if (!runId || !chunk) return;
    const normalizedChunk = String(chunk).trim().replace(/\s+\n/g, '\n');
    if (!normalizedChunk) return;
    if (worklogLastEntry.get(runId) === normalizedChunk) return;
    const current = worklogBuffer.get(runId) || '';
    const separator = current ? '\n' : '';
    setRunWorklog(runId, `${current}${separator}${normalizedChunk}`, sessionId);
    worklogLastEntry.set(runId, normalizedChunk);
}

function clearRunTransientState(runId) {
    if (!runId) return;
    const runSessionId = runToSession.get(runId);
    thinkingBuffer.delete(runId);
    worklogBuffer.delete(runId);
    worklogLastEntry.delete(runId);
    replies.delete(runId);
    activeRuns.delete(runId);
    runToSession.delete(runId);
    // Avoid hiding the drawer for completions from background sessions.
    if (!runSessionId || isCurrentVisibleSession(runSessionId)) {
        hideThinkingDrawer();
    }
}

function getThinkingBuffer(runId) {
    if (!runId) return '';
    return thinkingBuffer.get(runId) || '';
}

function setThinkingBuffer(runId, text) {
    if (!runId) return;
    thinkingBuffer.set(runId, text);
}

/** Shows the thinking of the chat on screen, after the user opened another one. */
export function showRunActivity() {
    hideThinkingDrawer(true);
    for (const [runId, text] of thinkingBuffer) {
        if (text && isCurrentVisibleSession(runToSession.get(runId))) updateThinkingDrawer('thinking', text);
    }
}

/**
 * Handle agent-specific events (tool calls, thinking, fallback).
 */
export function handleAgentEvent(payload) {
    const stream = payload?.stream;
    const runId = payload?.runId;
    const payloadSessionKey = payload?.sessionKey || payload?.data?.sessionKey || null;
    const sessionId = getRunSessionId(runId, payloadSessionKey);
    if (!sessionId) return;
    if (stream === 'note') {
        addMessageTo(sessionId, 'note', String(payload?.data?.text || ''));
        return;
    }
    const isCurrentTab = isCurrentVisibleSession(sessionId);
    const shouldRenderWorklog = isCurrentTab && !isVoiceModeActive();

    if (runId) {
        trackRun(runId, sessionId);
        heardFrom(runId);
    }

    if (stream === 'assistant' && runId) {
        const data = payload?.data;
        let didUpdateThinking = false;

        const updateBuffer = (chunk) => {
            const current = getThinkingBuffer(runId);
            const next = current + chunk;
            setThinkingBuffer(runId, next);
            if (isCurrentTab) {
                console.log(`[DRAM] Thought chunk: ${chunk.length} bytes`);
                updateThinkingDrawer('thinking', next);
            }
            appendRunWorklog(runId, 'analyzing your request', sessionId);
            didUpdateThinking = true;
        };

        if (data?.type === 'thinking' && typeof data?.thinking === 'string') {
            updateBuffer(data.thinking);
        }

        if (data?.content && Array.isArray(data.content)) {
            for (const block of data.content) {
                if (block.type === 'thinking' && typeof block.thinking === 'string') {
                    updateBuffer(block.thinking);
                }
            }
        }

        if (!didUpdateThinking && shouldRenderWorklog) {
            const progressLabel = getAssistantProgressLabel(data?.type);
            if (progressLabel) appendRunWorklog(runId, progressLabel, sessionId);
        }
    }

    if ((stream === 'tool' || stream === 'tools') && runId) {
        const data = payload?.data || {};
        const toolName = data?.name || data?.tool || data?.toolName || payload?.name || 'tool';
        const toolState = data?.status || data?.phase || data?.state || 'running';
        
        const command = data?.command || data?.input?.command || data?.args?.command || '';
        const targetPath = data?.path || data?.input?.path || data?.args?.path || data?.input?.file_path || data?.file_path || '';
        const url = data?.url || data?.input?.url || data?.args?.url || '';
        const query = data?.query || data?.input?.query || data?.args?.query || '';

        const commandPreview = typeof command === 'string' && command.length > 140
            ? `${command.slice(0, 140)}...`
            : command;
            
        let summary = `[ACTION] ${toolName.toUpperCase()} (${toolState})`;
        if (targetPath) summary += `\n  > target: ${targetPath}`;
        if (url) summary += `\n  > url: ${url}`;
        if (query) summary += `\n  > query: ${query}`;
        if (command) summary += `\n  $ ${commandPreview}`;
        
        const currentThinking = getThinkingBuffer(runId);
        // Ensure we don't duplicate logs if the engine sends multiple events for the same tool state
        if (!currentThinking.includes(summary)) {
            const nextThinking = currentThinking + (currentThinking ? '\n\n' : '') + summary;
            setThinkingBuffer(runId, nextThinking);
            if (isCurrentTab) {
                console.log(`[DRAM] Action log: ${toolName}`);
                updateThinkingDrawer('system activity', nextThinking);
            }
        }

        appendRunWorklog(runId, summary, sessionId);
    }

    if (stream === 'plan' && runId && Array.isArray(payload?.data?.entries)) {
        const marks = { completed: '[x]', in_progress: '[>]' };
        const plan = ['[PLAN]', ...payload.data.entries.map((entry) => `  ${marks[entry.status] || '[ ]'} ${entry.content}`)].join('\n');
        const nextThinking = [getThinkingBuffer(runId), plan].filter(Boolean).join('\n\n');
        setThinkingBuffer(runId, nextThinking);
        if (isCurrentTab) updateThinkingDrawer('system activity', nextThinking);
        appendRunWorklog(runId, plan, sessionId);
    }

    if (stream === 'lifecycle' && payload?.data?.phase === 'fallback' && runId) {
        const { model } = payload.data;
        const modelLabel = typeof model === 'string'
            ? (model.includes('/') ? model.split('/').pop() : model)
            : 'fallback model';
        heardFrom(runId, `using ${modelLabel} (fallback)`, true);
        if (isCurrentTab) {
            import('./renderer.js').then(m => m.updateInfobar({ model }));
            addSystemMessage(elements, `RESILIENCE: Primary model failed. Switched to ${modelLabel}.`);
        }
        appendRunWorklog(runId, `fallback -> ${modelLabel}`, sessionId);
    }

    if (stream === 'lifecycle' && payload?.data?.phase === 'start' && runId) {
        heardFrom(runId, 'working through response...');
        appendRunWorklog(runId, 'planning response', sessionId);
        
        // Initialize thinking buffer with start message for the drawer
        const startMsg = 'Initializing DRAM logic sequence...';
        setThinkingBuffer(runId, startMsg);
        
        if (isCurrentTab) {
            console.log(`[DRAM] Run started: ${runId}`);
            hideThinkingDrawer(true); // Force reset
            updateThinkingDrawer('processing', startMsg);
        }
    }

    if (stream === 'lifecycle' && payload?.data?.phase === 'error' && runId) {
        const errorText = payload?.data?.error || payload?.data?.message || 'run failed';
        appendRunWorklog(runId, `error: ${errorText}`, sessionId);
    }

    if (stream === 'lifecycle' && payload?.data?.phase === 'end' && runId) {
        thinkingBuffer.delete(runId);
        appendRunWorklog(runId, 'finalizing answer', sessionId);
        if (shouldRenderWorklog) {
            updateTypingWorklog(worklogBuffer.get(runId) || '');
        }
    }
}

/**
 * Processes chat-related events (streaming chunks, errors, completion).
 */
export function handleChatEvent(payload) {
    const extractTextContent = (value) => {
        if (typeof value === 'string') return value;
        if (Array.isArray(value)) {
            return value.map((item) => {
                if (typeof item === 'string') return item;
                if (item && typeof item === 'object') {
                    if (typeof item.text === 'string') return item.text;
                    if (typeof item.content === 'string') return item.content;
                }
                return '';
            }).join('');
        }
        if (value && typeof value === 'object' && typeof value.text === 'string') return value.text;
        return '';
    };

    const content = (
        extractTextContent(payload?.content)
        || extractTextContent(payload?.delta?.content)
        || extractTextContent(payload?.message?.content)
    );
    const thought = (
        extractTextContent(payload?.thought)
        || extractTextContent(payload?.delta?.thought)
    );
    const runId = payload?.runId;
    const state_event = payload?.state;
    const done = payload?.done || payload?.delta?.done || state_event === 'final' || state_event === 'aborted';
    const errorMessage = payload?.errorMessage;
    const payloadSessionKey = payload?.sessionKey || null;

    const sessionId = getRunSessionId(runId, payloadSessionKey);
    const targetSession = state.sessions.find(s => s.id === sessionId);
    const isFailure = state_event === 'error' || Boolean(errorMessage);
    if (!targetSession) {
        if (done || isFailure) clearRunTransientState(runId);
        return;
    }
    if (runId) {
        trackRun(runId, sessionId);
        heardFrom(runId);
    }
    const isCurrentTab = isCurrentVisibleSession(sessionId);
    const targetMessages = targetSession.messages;

    const endRun = () => {
        endTurn(runId);
        if (isCurrentTab) {
            updateTypingWorklog('');
            import('./voice-mode.js').then(m => m.hideVoiceThinking?.());
        }
        clearRunTransientState(runId);
    };

    // Another engine's model must not take the place of the one in DRAM's settings.
    if (payload?.meta && isCurrentTab && usesDramModel(sessionId)) import('./renderer.js').then(m => m.updateInfobar(payload.meta));

    if (thought) {
        const currentThinking = getThinkingBuffer(runId);
        const nextThinking = currentThinking + thought;
        setThinkingBuffer(runId, nextThinking);
        if (isCurrentTab) {
            console.log(`[DRAM] Thought (direct): ${thought.length} bytes`);
            updateThinkingDrawer('thinking', nextThinking);
        }
    }

    const lastMsg = targetMessages[targetMessages.length - 1];
    let reply = replies.get(runId) || (lastMsg?.role === 'assistant' && lastMsg.streaming && !runId ? lastMsg : null);

    if (isFailure) {
        if (reply) reply.streaming = false;
        if (isCurrentTab) resetTtsBuffer();
        endRun();
        addMessageTo(sessionId, 'assistant', translateGatewayError(errorMessage || 'An unknown error occurred.'), { meta: { failed: true } });
        return;
    }

    if (content) {
        // Only hide if the drawer ONLY contains the initial setup message.
        // If tools have run or model has thought, keep it visible (collapsed).
        const currentThinking = getThinkingBuffer(runId);
        const INITIAL_MSG = 'Initializing DRAM logic sequence...';
        if (!currentThinking || currentThinking === INITIAL_MSG) { 
             if (isCurrentTab) hideThinkingDrawer();
        }
        
        if (isCurrentTab && isVoiceModeActive()) import('./voice-mode.js').then(m => m.hideVoiceThinking?.());

        if (reply) {
            let nextChunk = content;
            if (typeof nextChunk === 'string' && typeof reply.content === 'string' && nextChunk.startsWith(reply.content)) {
                nextChunk = nextChunk.slice(reply.content.length);
            }
            if (nextChunk) {
                reply.content += nextChunk;
                if (isCurrentTab) updateMessageElement(reply);
                if (document.body.classList.contains('voice-active') && isCurrentTab) void processTtsStreaming(nextChunk, false);
            }
        } else {
            reply = { id: crypto.randomUUID(), role: 'assistant', content, streaming: true };
            if (runId) replies.set(runId, reply);
            targetMessages.push(reply);
            if (isCurrentTab) {
                renderMessage(reply);
                if (document.body.classList.contains('voice-active')) void processTtsStreaming(content, false);
            }
        }
        rememberChat(sessionId, { soon: true });
    }

    if (done) {
        rememberChat(sessionId);
        if (reply) {
            reply.streaming = false;
            const originalAssistantContent = typeof reply.content === 'string' ? reply.content : '';
            if (originalAssistantContent) {
                const canvasPayload = extractCanvasPayloadFromMessage(originalAssistantContent);
                if (canvasPayload) {
                    const previewText = buildCanvasPreviewMessage(canvasPayload);
                    if (previewText) reply.content = previewText;
                }
            }
            if (isCurrentTab) {
                void processTtsStreaming(null, true);
                updateMessageElement(reply);
            }
        }

        if (reply && runId) {
            const sourceContent = extractTextContent(payload?.content)
                || extractTextContent(payload?.delta?.content)
                || extractTextContent(payload?.message?.content)
                || '';
            const contentForCanvas = sourceContent || String(reply.content || '');
            if (contentForCanvas) maybeRenderAssistantCanvas(runId, contentForCanvas, isCurrentTab);
        }

        endRun();

        const usage = payload?.meta?.usage || payload?.usage;
        if (usage) {
            const model = payload?.meta?.model || state.currentActiveModelId || state.models.primary.id || 'unknown';
            const gatewayCost = Number(usage.cost);
            const cost = !isNaN(gatewayCost) ? gatewayCost : calculateCost(model, usage.inputTokens || 0, usage.outputTokens || 0);

            targetSession.sessionCost = (targetSession.sessionCost || 0) + cost;
            targetSession.sessionInputTokens = (targetSession.sessionInputTokens || 0) + (usage.inputTokens || 0);
            targetSession.sessionOutputTokens = (targetSession.sessionOutputTokens || 0) + (usage.outputTokens || 0);
            targetSession.localRequestCount = (targetSession.localRequestCount || 0) + 1;

            import('./usage-data.js').then(usageMod => {
                const provider = usageMod.getProviderForModel(model);
                const providerRequests = { ...targetSession.localProviderRequests };
                const existingProviderEntry = providerRequests[provider];
                const providerUsage = (existingProviderEntry && typeof existingProviderEntry === 'object')
                    ? { ...existingProviderEntry } : { requests: Number(existingProviderEntry || 0), inputTokens: 0, outputTokens: 0 };
                providerUsage.requests += 1;
                providerUsage.inputTokens += (usage.inputTokens || 0);
                providerUsage.outputTokens += (usage.outputTokens || 0);
                providerRequests[provider] = providerUsage;
                targetSession.localProviderRequests = providerRequests;

                if (isLocalModelIdentifier(model, provider)) {
                    const localModelKey = (typeof model === 'string' && model.trim()) ? model.trim() : `${provider || 'local'}/local`;
                    const localModelUsage = { ...(targetSession.localModelUsage || {}) };
                    const existingLocalEntry = localModelUsage[localModelKey];
                    const localEntry = (existingLocalEntry && typeof existingLocalEntry === 'object')
                        ? { ...existingLocalEntry } : { provider: provider || 'local', requests: 0, inputTokens: 0, outputTokens: 0 };
                    localEntry.provider = provider || localEntry.provider || 'local';
                    localEntry.requests += 1;
                    localEntry.inputTokens += (usage.inputTokens || 0);
                    localEntry.outputTokens += (usage.outputTokens || 0);
                    localModelUsage[localModelKey] = localEntry;
                    targetSession.localModelUsage = localModelUsage;
                }
            });
            if (reply) import('./renderer.js').then(m => m.updateMessageCost(reply, { cost: usage.cost === null ? null : cost, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens }));
        }
    }
}
