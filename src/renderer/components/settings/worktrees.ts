/** Settings: every separate copy of a project that DRAM keeps, to open or delete one. */
import type { WorktreeSummary } from '../../../shared/types/worktrees.js';
import { plainError } from '../../modules/agent-text.js';
import { renderSection } from '../../modules/ui-components.js';
import { workText } from '../../modules/worktree-text.js';
import { showToast } from '../dialog-toast.js';
import { add } from '../dialog-utils.js';
import { showConfirmDialog } from '../dialog.js';

const time = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export const renderWorktrees = () => renderSection({
    title: 'Separate copies',
    subtitle: 'Copies of a project that chats work in. One goes with its chat, unless it holds work that the project does not have.',
    content: '<div id="worktree-list" class="worktree-list"></div>'
});

async function askToDelete({ id, project }: WorktreeSummary): Promise<void> {
    const work = await window.dram.worktrees.look(id);
    const words = workText(work);
    const isSure = await showConfirmDialog({
        type: 'danger', title: 'Delete this separate copy?',
        message: words ? `It holds ${words}. That is lost for good.` : 'It holds nothing that the project does not have.',
        detail: `A copy of ${project}`, confirmText: 'Delete', cancelText: 'Keep'
    });
    if (isSure) await window.dram.worktrees.remove(id, work.seen);
}

function addRow(list: HTMLElement, worktree: WorktreeSummary): void {
    const { id, project, root, createdAt, chats } = worktree;
    const row = add(list, 'li', 'saved-chat worktree-row');
    const words = add(row, 'div', 'worktree-words');
    add(words, 'span', 'saved-chat-title', project).title = project;
    add(words, 'span', 'saved-chat-about', `${time.format(createdAt)} · ${chats.length ? `Used by ${chats.join(', ')}` : 'No chat uses it'}`);
    add(words, 'span', 'saved-chat-about', root).title = root;
    const addButton = (text: string, onPress: () => Promise<void>) => {
        const button = add(row, 'button', 'dialog-choice-button no', text) as HTMLButtonElement;
        button.type = 'button';
        button.setAttribute('aria-label', `${text}: ${root}`);
        button.addEventListener('click', async () => {
            button.disabled = true;
            await onPress().catch((err) => { showToast({ message: plainError(err), type: 'error' }); });
            button.disabled = false;
        });
        return button;
    };
    addButton('Open folder', () => window.dram.worktrees.open(id));
    if (chats.length === 0) addButton('Delete', () => askToDelete(worktree).finally(showWorktrees));
}

async function showWorktrees(): Promise<void> {
    const box = document.getElementById('worktree-list');
    if (!box) return;
    let all: WorktreeSummary[];
    try {
        all = await window.dram.worktrees.list();
    } catch (err) {
        box.textContent = plainError(err);
        return;
    }
    box.replaceChildren();
    if (all.length === 0) {
        add(box, 'p', 'saved-chat-about', 'There are none. Turn on "Separate copy" above a new chat to make one.');
        return;
    }
    const list = add(box, 'ul', 'saved-chats-list');
    for (const each of all) addRow(list, each);
}

export function setupWorktrees(on: (target: any, event: string, handler: (event: any) => void) => void): void {
    on(document, 'settingsTabChanged', (event) => { if (event.detail?.tab === 'workspace') void showWorktrees(); });
}
