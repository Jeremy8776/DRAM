/**
 * Brings the work from a chat's separate copy to the project: the user sees each change first, and then says yes.
 *
 * Invariant: what is written is exactly what was shown. Main compares again, and stops when anything moved on.
 */
import { inReadingOrder } from '../../shared/changed-files.js';
import type { WorktreeWork } from '../../shared/types/worktrees.js';
import { plainError } from '../modules/agent-text.js';
import { filesText, resultText } from '../modules/changes-text.js';
import { addMessageTo } from '../modules/renderer.js';
import { aboutFile, bringBackText } from '../modules/worktree-text.js';
import { addFileToRead } from './changes-file.js';
import { closeDialog, setActiveDialog } from './dialog-state.js';
import { add, createDialogOverlay, ensureDialogAnimations } from './dialog-utils.js';

const api = () => window.dram.worktrees;

function addButton(parent: HTMLElement, text: string, tone: 'yes' | 'no', onPress: () => void): HTMLButtonElement {
    const button = add(parent, 'button', `dialog-choice-button ${tone}`, text) as HTMLButtonElement;
    button.type = 'button';
    button.addEventListener('click', onPress);
    return button;
}

/** `onDone` runs when everything is in the project. */
export async function showBringBack(chatId: string, worktreeId: string, onDone = () => { }): Promise<void> {
    const opener = document.activeElement as HTMLElement | null;
    closeDialog();
    const overlay = createDialogOverlay();
    const box = add(overlay, 'div', 'dialog-box dialog-choice bring-back');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', 'Bring the work back');
    box.tabIndex = -1;
    add(box, 'h3', 'dialog-choice-title', 'Bring the work back');
    const body = add(box, 'div', 'bring-back-body');
    const foot = add(box, 'div', 'handover-foot');
    const status = add(foot, 'p', 'agents-status');
    status.setAttribute('role', 'status');
    const buttons = add(foot, 'div', 'dialog-choice-buttons');
    const say = (words: string, tone = '') => { status.textContent = words; status.dataset.tone = tone; };

    const bring = async ({ seen, project }: WorktreeWork) => {
        for (const button of buttons.querySelectorAll('button')) button.disabled = true;
        say('Writing the files.');
        try {
            const result = await api().bringBack(worktreeId, seen);
            const words = result.left.length ? resultText(result, 'brought back') : `${filesText(result.done.length)} brought back`;
            addMessageTo(chatId, 'note', `${words.replace(/\.$/, '')}. ${result.left.length ? '' : `The changes are in ${project} now, and they are not committed.`}`.trim());
            closeDialog();
            if (result.left.length === 0) onDone();
        } catch (err) {
            await draw(plainError(err));
        }
    };

    const draw = async (problem = '') => {
        body.replaceChildren();
        buttons.replaceChildren();
        addButton(buttons, 'Close', 'no', closeDialog);
        say(problem || 'Comparing the copy with the project.', problem ? 'bad' : '');
        let work: WorktreeWork;
        try {
            work = await api().look(worktreeId);
        } catch (err) {
            say(plainError(err), 'bad');
            return;
        }
        if (!box.isConnected) return;
        if (!problem) say('');
        const { canBring, message, notes } = bringBackText(work);
        add(body, 'p', 'dialog-choice-message', message);
        for (const note of notes) add(body, 'p', 'agents-warning', note);
        for (const file of inReadingOrder(work.files)) {
            addFileToRead(body, file.path, aboutFile(file), false, () => api().lines(worktreeId, file.path), { canNote: false });
        }
        if (canBring) addButton(buttons, 'Bring back', 'yes', () => void bring(work));
    };

    // A press beside the dialog does not close it, because it may be at work.
    const handleEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') closeDialog(); };
    document.addEventListener('keydown', handleEscape);
    ensureDialogAnimations();
    setActiveDialog({ overlay, handleEscape, onClose: () => {
        (opener?.isConnected ? opener : document.querySelector<HTMLElement>('.chat-bar-bring-back') ?? document.getElementById('message-input'))?.focus();
    } });
    document.body.appendChild(overlay);
    box.focus();
    await draw();
}
