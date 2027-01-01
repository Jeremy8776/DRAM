/**
 * The two sides of a comparison, and which of them hear the next message.
 *
 * Invariant: both sides get the same words, unless the user turned that off for this comparison.
 */
import type { ChatPair } from '../../shared/types/chat.js';
import { engineOf } from './chat-engines.js';
import { infoOf } from './session-info.js';
import { state } from './state.js';

export type Sides = Record<ChatPair['side'], string>;

/** The comparisons in which only the chat in use hears the user. By the left chat. */
const separate = new Set<string>();

const find = (chatId: string) => state.sessions.find(({ id }) => id === chatId);

/** Null when this chat is not compared, or when the other chat is closed. */
export function sidesOf(chatId: string): Sides | null {
    const pair: ChatPair | undefined = find(chatId)?.pair;
    if (!pair || !find(pair.with)) return null;
    return pair.side === 'left' ? { left: chatId, right: pair.with } : { left: pair.with, right: chatId };
}

/** The other side, when it is open. */
export function otherSide(chatId: string): string | null {
    const sides = sidesOf(chatId);
    return sides && (sides.left === chatId ? sides.right : sides.left);
}

/** The agent of a side. The same agent can be on both, so then the sides are numbered. */
export function sideName(chatId: string): string {
    const name = engineOf(chatId)?.name || 'The agent';
    const sides = sidesOf(chatId);
    if (!sides || engineOf(sides.left)?.id !== engineOf(sides.right)?.id) return name;
    return `${name} ${sides.left === chatId ? 1 : 2}`;
}

export function tellsBoth(chatId: string): boolean {
    const sides = sidesOf(chatId);
    return Boolean(sides && !separate.has(sides.left));
}

export function setTellsBoth(chatId: string, isBoth: boolean): void {
    const sides = sidesOf(chatId);
    if (!sides) return;
    if (isBoth) separate.delete(sides.left);
    else separate.add(sides.left);
}

/** The chats that get what the user sends in this one, the chat itself first. */
export function chatsToTell(chatId: string): string[] {
    const other = tellsBoth(chatId) ? otherSide(chatId) : null;
    return other ? [chatId, other] : [chatId];
}

/** The side that cannot read images, when one of these says so. Both must get the same message. */
export const whoReadsNoImages = (chatIds: string[]): string | null => {
    const blind = chatIds.length > 1 ? chatIds.find((id) => infoOf(id)?.images === false) : undefined;
    return blind ? sideName(blind) : null;
};
