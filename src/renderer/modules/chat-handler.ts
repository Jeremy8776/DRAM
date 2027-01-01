/**
 * DRAM Chat Event Handler
 * Processes streaming chunks, tool calls, and lifecycle events.
 */
import { addText, addThought, addTool, changePart, hasWork, readToolData, setPlan } from '../../shared/message-parts.js';
import { announceActivity } from './chat-activity.js';
import { state } from './state.js';
import { elements } from './elements.js';
import {
    updateMessageElement,
    addMessageTo,
    renderMessage,
    updateRecord
} from './renderer.js';
import { calculateCost, addSystemMessage, translateGatewayError } from './utils.js';
import { resetTtsBuffer, processTtsStreaming } from './tts-handler.js';
import { extractCanvasPayloadFromMessage, buildCanvasPreviewMessage, maybeRenderAssistantCanvas } from './chat-canvas.js';
import { rememberChat } from './chats.js';
import { addNotice } from './notices.js';
import { isShown } from './panes.js';
import { usesDramModel } from './session-info.js';
import { endTurn, heardFrom } from './turns.js';
import { resolveKnownSessionId, isLocalModelIdentifier } from './agent-utils.js';
import { followWork, settleWork, startWork } from './work-drawer.js';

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

/** On the message at once, so that it is there when the chat is saved. */
function showUsage(reply, usage) {
    reply.usage = usage;
    import('./renderer.js').then((m) => m.updateMessageCost(reply, usage));
}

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

/** The chat that the user works in. Its work goes to the drawer, and its words to the voice. */
function isCurrentVisibleSession(sessionId) {
    return sessionId === state.currentSessionId;
}

function clearRunTransientState(runId) {
    if (!runId) return;
    const runSessionId = runToSession.get(runId);
    replies.delete(runId);
    activeRuns.delete(runId);
    runToSession.delete(runId);
    // Avoid hiding the drawer for completions from background sessions.
    if (!runSessionId || isCurrentVisibleSession(runSessionId)) {
        settleWork();
    }
}

/** Shows the work of the chat on screen, after the user opened another one. */
export function showRunActivity() {
    for (const [runId, reply] of replies) {
        if (isCurrentVisibleSession(runToSession.get(runId))) followWork(reply);
    }
}

/** The message that a run writes to. Its first word or step makes the message. */
function replyOf(runId, session) {
    let reply = replies.get(runId);
    if (!reply) {
        reply = { id: crypto.randomUUID(), runId, role: 'assistant', content: '', streaming: true, parts: [], meta: {} };
        if (runId) replies.set(runId, reply);
        session.messages.push(reply);
        renderMessage(reply);
        announceActivity();
    }
    return reply;
}

/** `add` takes the parts of the reply, and gives back the new ones. */
function addWork(runId, sessionId, add) {
    const session = runId && state.sessions.find(({ id }) => id === sessionId);
    const before = replies.get(runId)?.parts || [];
    const parts = add(before);
    if (!session || parts === before) return;
    const reply = replyOf(runId, session);
    reply.parts = parts;
    rememberChat(sessionId, { soon: true });
    if (isShown(sessionId)) updateRecord(reply);
    if (isCurrentVisibleSession(sessionId)) followWork(reply);
}

/** News about something in a reply that is over. Nothing in the chat begins or ends by it. */
function changeOldReply(runId, sessionId, change) {
    const reply = state.sessions.find(({ id }) => id === sessionId)?.messages.findLast((msg) => msg.runId === runId);
    if (!reply) return;
    reply.parts = changePart(reply.parts || [], change);
    rememberChat(sessionId, { soon: true });
    if (isShown(sessionId)) updateRecord(reply);
}

/** Nothing more will be added to this reply, so a step that still ran is not finished. */
function closeReply(reply, isCurrent) {
    reply.streaming = false;
    updateRecord(reply);
    announceActivity();
    if (isCurrent) followWork(reply);
}

/** The engine is gone. Whatever its chat was waiting for will not come. */
export function closeReplies(sessionId) {
    for (const [runId, reply] of [...replies]) {
        if (runToSession.get(runId) !== sessionId) continue;
        closeReply(reply, isCurrentVisibleSession(sessionId));
        clearRunTransientState(runId);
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
    if (stream === 'notice') {
        addNotice(sessionId, payload.data);
        return;
    }
    // The chat works for as long as one of its subagents does.
    if (stream === 'record' && payload.data?.put?.type === 'agent') announceActivity();
    if (stream === 'record' && payload.isOver) {
        changeOldReply(runId, sessionId, payload.data);
        return;
    }
    const isCurrentTab = isCurrentVisibleSession(sessionId);

    if (runId) {
        trackRun(runId, sessionId);
        heardFrom(runId);
    }

    if (stream === 'assistant' && runId) {
        const data = payload?.data;
        const thoughts = [data, ...(Array.isArray(data?.content) ? data.content : [])]
            .filter((block) => block?.type === 'thinking' && typeof block.thinking === 'string').map(({ thinking }) => thinking);
        if (thoughts.length) addWork(runId, sessionId, (parts) => thoughts.reduce(addThought, parts));
    }

    if ((stream === 'tool' || stream === 'tools') && runId) {
        const report = readToolData({ name: payload?.name, ...payload?.data });
        addWork(runId, sessionId, (parts) => addTool(parts, report));
    }

    if (stream === 'record' && runId) addWork(runId, sessionId, (parts) => changePart(parts, payload.data));

    if (stream === 'plan' && runId && Array.isArray(payload?.data?.entries)) {
        addWork(runId, sessionId, (parts) => setPlan(parts, payload.data.entries));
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
    }

    if (stream === 'lifecycle' && payload?.data?.phase === 'start' && runId) {
        heardFrom(runId, 'working through response...');
        if (isCurrentTab) startWork();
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

    const endRun = () => {
        endTurn(runId);
        if (isCurrentTab) {
            import('./voice-mode.js').then(m => m.hideVoiceThinking?.());
        }
        clearRunTransientState(runId);
    };

    // Another engine's model must not take the place of the one in DRAM's settings.
    if (payload?.meta && isCurrentTab && usesDramModel(sessionId)) import('./renderer.js').then(m => m.updateInfobar(payload.meta));

    if (thought) addWork(runId, sessionId, (parts) => addThought(parts, thought));

    let reply = replies.get(runId) || (!runId && targetSession.messages.at(-1)?.streaming ? targetSession.messages.at(-1) : null);

    if (isFailure) {
        if (reply) closeReply(reply, isCurrentTab);
        if (isCurrentTab) resetTtsBuffer();
        endRun();
        // A guess from a word in it, such as "check your key in Settings", would hide what the agent says to do.
        const reason = payload?.isErrorWorded && errorMessage ? `**Failed:** ${errorMessage}` : translateGatewayError(errorMessage || 'An unknown error occurred.');
        addMessageTo(sessionId, 'assistant', reason, { meta: { failed: true } });
        return;
    }

    if (content) {
        // The text says more than a drawer with nothing in it yet.
        if (isCurrentTab && !hasWork(reply?.parts)) settleWork();
        if (isCurrentTab && isVoiceModeActive()) import('./voice-mode.js').then(m => m.hideVoiceThinking?.());

        reply ||= replyOf(runId, targetSession);
        // Some engines send the whole text again each time.
        const nextChunk = content.startsWith(reply.content) ? content.slice(reply.content.length) : content;
        if (nextChunk) {
            reply.content += nextChunk;
            reply.parts = addText(reply.parts, nextChunk, payload?.message?.id);
            if (isShown(sessionId)) {
                updateMessageElement(reply);
                updateRecord(reply);
            }
            if (isCurrentTab && isVoiceModeActive()) void processTtsStreaming(nextChunk, false, runId);
        }
        rememberChat(sessionId, { soon: true });
    }

    if (done) {
        if (state_event !== 'aborted') targetSession.isUnseen = true;
        rememberChat(sessionId);
        if (reply) {
            closeReply(reply, isCurrentTab);
            const originalAssistantContent = typeof reply.content === 'string' ? reply.content : '';
            if (originalAssistantContent) {
                const canvasPayload = extractCanvasPayloadFromMessage(originalAssistantContent);
                if (canvasPayload) {
                    const previewText = buildCanvasPreviewMessage(canvasPayload);
                    if (previewText) reply.content = previewText;
                }
            }
            if (isCurrentTab) void processTtsStreaming(null, true, runId);
            if (isShown(sessionId)) updateMessageElement(reply);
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
        announceActivity();

        const usage = payload?.meta?.usage || payload?.usage;
        if (usage === null && reply) {
            showUsage(reply, { cost: null, inputTokens: null, outputTokens: null });
        } else if (usage) {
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
            if (reply) showUsage(reply, { cost: usage.cost === null ? null : cost, inputTokens: usage.inputTokens === undefined ? 0 : usage.inputTokens, outputTokens: usage.outputTokens === undefined ? 0 : usage.outputTokens });
        }
    }
}
