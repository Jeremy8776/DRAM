/** Knows which chats can have a separate copy of their project, and puts a chat in one. */
import type { WorktreeWork } from '../../shared/types/worktrees.js';
import { getDefaultFolder } from './chats.js';
import { state } from './state.js';

const api = () => window.dram.chats;
const redraw = () => window.dispatchEvent(new CustomEvent('dram:chat:changed'));

/** By folder: why there can be no copy, or null when there can. */
const reasons = new Map<string, string | null>();
const asking = new Set<string>();
const making = new Set<string>();

const folderOf = (chatId: string) => state.sessions.find(({ id }) => id === chatId)?.folder || getDefaultFolder();

/** Undefined until DRAM has looked. Then the chat bar is drawn again. */
export function whyNoWorktree(chatId: string): string | null | undefined {
    const folder = folderOf(chatId);
    if (reasons.has(folder)) return reasons.get(folder);
    if (!asking.has(folder)) {
        asking.add(folder);
        api().whyNoWorktree(chatId).catch(() => 'DRAM could not look at this folder.').then((why) => {
            reasons.set(folder, why);
            asking.delete(folder);
            redraw();
        });
    }
    return undefined;
}

/** The user can make a project or a commit at any time, so each look at a chat asks again. */
export const forgetReasons = (): void => reasons.clear();

export const isMaking = (chatId: string): boolean => making.has(chatId);

export async function makeWorktree(chatId: string): Promise<void> {
    if (making.has(chatId)) return;
    making.add(chatId);
    redraw();
    try {
        await api().makeWorktree(chatId);
    } finally {
        making.delete(chatId);
        redraw();
    }
}

/** Null when DRAM cannot tell. Then nothing may be deleted. */
export const lookAt = (id: string): Promise<WorktreeWork | null> => window.dram.worktrees.look(id).catch((err) => {
    console.error('[Worktrees] Could not look at a copy:', err?.message || err);
    return null;
});
