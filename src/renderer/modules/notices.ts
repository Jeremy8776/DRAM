/**
 * Shows what an agent's program tells the user beside the conversation, as a small line in the chat.
 *
 * Invariants:
 * - It is plain text, and it says who sent it. It must not pass for a remark of DRAM, or for a reply.
 * - It is saved with the chat, but it is no part of the conversation: no agent is told, and it does not change the state
 *   of the chat.
 * - The same notice again only counts up, so that it cannot push the conversation away.
 */
import type { Notice } from '../../shared/types/message-parts.js';
import { rememberChat } from './chats.js';
import { addMessageTo, drawNotice } from './renderer.js';
import { state } from './state.js';

const isSame = (a: Notice, b: Notice) => a.from === b.from && a.severity === b.severity && a.title === b.title && a.description === b.description;

export function addNotice(chatId: string, notice: Notice): void {
    const messages: any[] = state.sessions.find(({ id }) => id === chatId)?.messages ?? [];
    // Only the notices at the end of the chat, and not one from before the last reply.
    const before = messages.filter(({ role }) => role !== 'notice').at(-1);
    const known = messages.slice(messages.indexOf(before) + 1).find(({ meta }) => isSame(meta.notice, notice));
    if (known) {
        known.meta.count++;
        drawNotice(known);
        rememberChat(chatId);
    } else {
        addMessageTo(chatId, 'notice', notice.title, { meta: { notice, count: 1 } });
    }
}
