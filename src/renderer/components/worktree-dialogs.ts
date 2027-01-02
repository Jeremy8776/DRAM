/** The questions about a separate copy: making one, and what happens to it when its chat goes. */
import type { ChatRecord } from '../../shared/types/chat.js';
import { plainError } from '../modules/agent-text.js';
import { deleteTab } from '../modules/tabs.js';
import { ABOUT, workText } from '../modules/worktree-text.js';
import { lookAt, makeWorktree } from '../modules/worktrees.js';
import { showChoiceDialog } from './dialog-choice.js';
import { showToast } from './dialog-toast.js';
import { showConfirmDialog } from './dialog.js';

const KEPT = 'Settings, under Workspace, lists it.';

export async function askToMakeWorktree(chatId: string): Promise<void> {
    const opener = document.activeElement as HTMLElement | null;
    const answer = await showChoiceDialog({
        title: 'Work in a separate copy?',
        message: ABOUT,
        choices: [
            { id: 'no', label: 'Cancel', tone: 'no', lasting: false },
            { id: 'yes', label: 'Make the copy', tone: 'yes', lasting: false }
        ]
    });
    if (answer !== 'yes') return opener?.focus();
    // The button redraws while the copy is made, so the focus goes to what the user does next.
    document.getElementById('message-input')?.focus();
    await makeWorktree(chatId);
}

/** Before the chat goes to another folder. Returns false when it should stay. */
export async function mayLeaveWorktree(worktreeId: string): Promise<boolean> {
    const work = await lookAt(worktreeId);
    if (work && !work.hasWork) return true;
    return showConfirmDialog({
        title: 'Leave the separate copy?',
        message: `${work ? `It holds ${workText(work)}.` : 'DRAM cannot tell if it holds work.'} DRAM keeps the copy. ${KEPT}`,
        confirmText: 'Leave it', cancelText: 'Stay'
    }) as Promise<boolean>;
}

const gone = (title: string) => `"${title}" will be gone for good.`;

/**
 * Deletes a chat after a question. Its copy goes along only when it holds nothing, or when the user says so.
 * `lead` takes the place of the sentence that names the chat.
 */
export async function askToDeleteChat({ id, title, worktree }: ChatRecord, { ask = 'Delete this chat?', lead = gone(title), no = '' } = {}): Promise<void> {
    const work = worktree && await lookAt(worktree.id);
    if (!work?.hasWork || work.isShared) {
        const about = !worktree ? 'Files that the agent made stay where they are.'
            : !work ? `DRAM cannot tell if its separate copy holds work, so it keeps the copy. ${KEPT}`
                : work.isShared ? 'Its separate copy stays, because another chat works there too.'
                    : 'Its separate copy goes too. It holds nothing that the project does not have.';
        const isSure = await showConfirmDialog({ title: ask, message: `${lead} ${about}`, type: 'danger', confirmText: 'Delete', cancelText: no || 'Keep' });
        if (isSure) await deleteTab(id);
        return;
    }
    const answer = await showChoiceDialog({
        title: ask,
        message: `${lead}\n\nIts separate copy holds ${workText(work)}. If you delete the copy too, that is lost for good.`,
        choices: [
            { id: 'no', label: no || 'Cancel', tone: 'no', lasting: false },
            { id: 'both', label: 'Delete the chat and the copy', tone: 'no', lasting: false },
            { id: 'chat', label: 'Delete the chat, keep the copy', tone: 'yes', lasting: false }
        ]
    });
    if (answer !== 'both' && answer !== 'chat') return;
    await deleteTab(id);
    if (answer === 'chat') return;
    await window.dram.worktrees.remove(work.id, work.seen).catch((err) => {
        showToast({ message: `The chat is deleted, but the copy is not. ${plainError(err)} ${KEPT}`, type: 'error' });
    });
}
