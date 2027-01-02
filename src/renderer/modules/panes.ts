/**
 * Which chats are on screen, and where each one is drawn. Mostly that is one chat. The two sides of a comparison are
 * shown beside each other.
 *
 * Invariants:
 * - The user works in one chat: `state.currentSessionId`. The message box and the rows around it are about that one.
 * - `elements.messages` is always the list of that chat.
 */
import type { ChatPair } from '../../shared/types/chat.js';
import { elements } from './elements.js';
import { sidesOf } from './pairs.js';
import type { Sides } from './pairs.js';
import { state } from './state.js';

type Side = ChatPair['side'];

export interface Pane {
    chatId: string;
    list: HTMLElement;
}

export const SIDES: Side[] = ['left', 'right'];
const LISTS: Record<Side, string> = { left: 'message-container', right: 'message-container-right' };

let shown: Sides | null = null;

const listAt = (side: Side) => document.getElementById(LISTS[side])!;

/** Both lists, shown or not. */
export const allLists = (): HTMLElement[] => SIDES.map(listAt);

/** The two chats beside each other, or null. */
export const shownSides = (): Sides | null => shown;

export function shownPanes(): Pane[] {
    if (!shown) return [{ chatId: state.currentSessionId, list: elements.messages }];
    return SIDES.map((side) => ({ chatId: shown![side], list: listAt(side) }));
}

export const isShown = (chatId: string): boolean => shownPanes().some((pane) => pane.chatId === chatId);

/** Where a chat is drawn. Null when it is not on screen. */
export const listOf = (chatId: string): HTMLElement | null => shownPanes().find((pane) => pane.chatId === chatId)?.list ?? null;

/**
 * The places for a row about one chat, each with its chat. `null` is a place that must stay empty: above the message
 * box while two chats are shown, and under each list while there is one.
 */
export function placesFor(name: string): [HTMLElement, string | null][] {
    const places: [HTMLElement | null, string | null][] = [
        [document.getElementById(name), shown ? null : state.currentSessionId],
        ...SIDES.map((side): [HTMLElement | null, string | null] => [document.getElementById(`${name}-${side}`), shown?.[side] ?? null])
    ];
    return places.filter((place): place is [HTMLElement, string | null] => place[0] !== null);
}

/**
 * Shows the chat in use, with the other side when it is compared. Returns false when it was on screen already, so that
 * nothing has to be drawn again, and the user keeps their place.
 */
export function arrange(): boolean {
    const before = shown;
    shown = sidesOf(state.currentSessionId);
    const isNew = !shown || shown.left !== before?.left || shown.right !== before?.right;
    const box = document.getElementById('panes');
    if (!box) return isNew;
    box.classList.toggle('is-split', shown !== null);
    for (const side of SIDES) {
        // A narrow window hides the list that is not in use, so a chat on its own must count as in use.
        const isCurrent = shown ? shown[side] === state.currentSessionId : side === 'left';
        document.getElementById(`pane-${side}`)?.classList.toggle('is-current', isCurrent);
        if (isCurrent) elements.messages = listAt(side);
    }
    if (!shown && before) listAt('right').replaceChildren();
    return isNew;
}
