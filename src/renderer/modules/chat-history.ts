/**
 * Puts a chat's saved messages on screen.
 *
 * Invariant: opening a saved chat can take an agent seconds, and the user can send a message in that
 * time. What was added since the request stays, below the saved messages, with its stop button.
 */
import { addMessage, clearMessages, renderMessage } from './renderer.js';
import { elements } from './elements.js';
import { state } from './state.js';

let request: { sessionKey: string; shown: Set<any> } | null = null;

/** Call when asking for the history, so that later messages can be told apart. */
export function expectHistory() {
    request = { sessionKey: state.sessionKey, shown: new Set(state.messages) };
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

    const added = state.messages.filter((msg) => !shown.has(msg));
    clearMessages({ keepTyping: true });
    for (const { role, content } of saved) {
        if (role !== 'user' && role !== 'assistant') continue;
        addMessage(role, Array.isArray(content) ? content.map((part) => part.text || part).join('') : content, false, false);
    }
    // The same objects, because a reply that is still streaming keeps writing to its own.
    for (const msg of added) {
        state.messages.push(msg);
        renderMessage(msg);
    }
    if (elements.messages) elements.messages.scrollTop = elements.messages.scrollHeight;
}
