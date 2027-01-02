/**
 * The one list of panels beside the chat. DRAM's own and the user's register here in the same way, and each gets a
 * command from it.
 *
 * Invariant: there is room for one at a time, so a panel that opens closes the others. No panel knows another one.
 */
import { registerActions } from './actions.js';
import type { Action } from './actions.js';

export interface SidePanel extends Pick<Action, 'id' | 'title' | 'group' | 'keys' | 'words' | 'isReady'> {
    isOpen(): boolean;
    open(): unknown;
    /** `isReplaced` is true when another panel takes its place, and the focus with it. */
    close(isReplaced: boolean): void;
}

const sources = new Map<string, () => SidePanel[]>();

const allPanels = (): SidePanel[] => [...sources.values()].flatMap((list) => list());

export const showChat = (): void => { document.querySelector<HTMLElement>('#btn-show-chat')?.click(); };

/** `list` is asked each time, so it can follow what is there now. */
export function registerSidePanels(owner: string, list: () => SidePanel[]): void {
    sources.set(owner, list);
    registerActions(`panels:${owner}`, () => list().map(({ isOpen, open, close, ...action }) => ({
        ...action,
        run: () => {
            // One that is open behind Settings is not on screen, so the user wants to see it.
            const isSeen = isOpen() && document.querySelector('#chat-view')?.classList.contains('active');
            showChat();
            return isSeen ? close(false) : isOpen() ? undefined : open();
        }
    })));
}

/** True when the user has another panel than this one open. */
export const isOtherPanelOpen = (id: string): boolean => allPanels().some((panel) => panel.id !== id && panel.isOpen());

/** Call when the panel with this id opens. */
export function closeOtherPanels(id: string): void {
    for (const panel of allPanels()) if (panel.id !== id && panel.isOpen()) panel.close(true);
}
