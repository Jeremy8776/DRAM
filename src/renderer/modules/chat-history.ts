/**
 * Puts a chat's saved messages on screen.
 *
 * Invariant: opening a saved chat can take an agent seconds, and the user can send a message in that
 * time. What was added since the request stays, below the saved messages, with its stop button.
 */
import { hasWork, readParts } from '../../shared/message-parts.js';
import type { ReplyChanges } from '../../shared/types/changes.js';
import type { ReplyUsage } from '../../shared/types/chat.js';
import type { MessagePart } from '../../shared/types/message-parts.js';
import { addMessageTo, clearMessages, renderMessage } from './renderer.js';
import { elements } from './elements.js';
import { countImages } from './saved-images.js';
import { state } from './state.js';
import { addSystemMessage, translateGatewayError } from './utils.js';

let request: { sessionKey: string; shown: Set<any> } | null = null;

/** Call when asking for the history, so that later messages can be told apart. */
export function expectHistory() {
    request = { sessionKey: state.sessionKey, shown: new Set(state.messages) };
}

/** What DRAM knows about a message beyond its words. */
const hasRecord = ({ role, parts, changes, usage, meta }: any) => (role === 'assistant' && Boolean(hasWork(parts) || changes || usage)) || Boolean(meta?.byDram) || countImages(meta) > 0;

/** Takes the record of the message with these words, so that the same words later get the next one. */
function takeRecord(role: string, text: string, withRecord: any[]): any {
    const at = withRecord.findIndex((msg) => msg.role === role && msg.content.trim() === text.trim());
    return at < 0 ? null : withRecord.splice(at, 1)[0];
}

/**
 * An engine that remembers only the words must not make DRAM forget the work, what the turn changed or used, or the
 * images. Images that the engine does give win over DRAM's.
 * shortcut: a reply without words, or with other words than DRAM showed, loses its record here.
 */
function recordOf(role: string, text: string, parts: MessagePart[], images: string[], withRecord: any[]): { parts?: MessagePart[]; changes?: ReplyChanges; usage?: ReplyUsage; meta: any } {
    const known = takeRecord(role, text, withRecord);
    const { savedImages, imageFiles, images: shown, byDram, asked } = known?.meta ?? {};
    const meta = {
        ...(byDram ? { byDram, asked } : {}),
        ...(images.length > 0 ? { images } : countImages(known?.meta) > 0 ? { savedImages, imageFiles, images: shown } : {})
    };
    if (role !== 'assistant') return { meta };
    return { parts: hasWork(parts) || !known ? parts : known.parts, changes: known?.changes, usage: known?.usage, meta };
}

/** The words of a saved message. An engine can put its thoughts and its tools in the same list. */
function wordsOf(content: any): string {
    if (!Array.isArray(content)) return String(content || '');
    return content.map((part) => (typeof part === 'string' ? part : typeof part?.text === 'string' ? part.text : '')).join('');
}

const picturesOf = (content: any): string[] => (Array.isArray(content) ? content : [])
    .filter((part) => part?.type === 'image' && typeof part.data === 'string' && /^image\/[\w.+-]+$/.test(part.mimeType))
    .map((part) => `data:${part.mimeType};base64,${part.data}`);

/** Opening a saved chat failed. Without this, the user would look at an empty chat and not know why. */
export function historyFailed(reason: string) {
    const isOnScreen = request?.sessionKey === state.sessionKey;
    request = null;
    if (isOnScreen && state.messages.length === 0) addSystemMessage(elements, reason);
}

/** `chatId` is the chat that the messages say they belong to, when they do. */
export function showHistory(saved: any[], chatId: string | null = null) {
    // An answer about one chat, after the history of another one was asked for.
    if (chatId && request && chatId !== request.sessionKey) return;
    const { sessionKey, shown } = request || { sessionKey: state.sessionKey, shown: new Set(state.messages) };
    request = null;
    // The user moved to another tab, and these messages are not for that one.
    if (sessionKey !== state.sessionKey) return;
    // The engine lost the chat. DRAM's own copy is better than nothing.
    if (saved.length === 0) return;

    // No engine's history holds a reply that is still growing.
    const added = state.messages.filter((msg) => !shown.has(msg) || msg.streaming);
    const withRecord = state.messages.filter((msg) => hasRecord(msg) && !added.includes(msg));
    const last = state.messages.filter((msg) => !added.includes(msg)).at(-1);
    clearMessages({ keepTyping: true });
    for (const { role, content, parts, runId, failed } of saved) {
        if (role !== 'user' && role !== 'assistant') continue;
        const text = wordsOf(content);
        if (failed) {
            addMessageTo(sessionKey, role, translateGatewayError(text), { scroll: false, meta: { failed: true } });
            continue;
        }
        const images = picturesOf(content);
        const record = recordOf(role, text, readParts(parts), images, withRecord);
        // A step of the work, without words or a record. It would be an empty line with a name.
        if (!text.trim() && countImages(record.meta) === 0 && !record.changes && !hasWork(record.parts)) continue;
        addMessageTo(sessionKey, role, text, { scroll: false, runId, ...record });
    }
    // An engine that failed before it began has nothing of that in its history. The user must still see why no answer came.
    if (last?.meta?.failed && state.messages.at(-1)?.role === 'user') addMessageTo(sessionKey, last.role, last.content, { scroll: false, meta: { failed: true } });
    // The same objects, because a reply that is still streaming keeps writing to its own.
    for (const msg of added) {
        state.messages.push(msg);
        renderMessage(msg);
    }
    if (elements.messages) elements.messages.scrollTop = elements.messages.scrollHeight;
}
