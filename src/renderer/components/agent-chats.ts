/** The chats that an agent keeps itself, such as the ones started in its own terminal, to open one in DRAM. */
import type { AgentChat } from '../../shared/types/chat.js';
import { reopen } from '../modules/chats.js';
import { plainError } from '../modules/agent-text.js';
import { addMessageTo } from '../modules/renderer.js';
import { switchTab } from '../modules/tabs.js';
import { closeDialog, setActiveDialog } from './dialog-state.js';
import { showToast } from './dialog-toast.js';
import { add, createDialogOverlay, ensureDialogAnimations } from './dialog-utils.js';

const time = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

async function openChat(ownId: string, agentName: string): Promise<void> {
    closeDialog();
    try {
        const { id, tellsHistory } = await window.dram.chats.openFromAgent(ownId);
        if (!await reopen(id)) return;
        switchTab(id);
        if (!tellsHistory) addMessageTo(id, 'note', `${agentName} opens this chat again, but it does not tell DRAM what was said in it.`);
    } catch (err) {
        showToast({ message: plainError(err), type: 'error' });
    }
}

function addRow(list: HTMLElement, { id, title, updatedAt }: AgentChat, agentName: string): void {
    const button = add(add(list, 'li', 'saved-chat'), 'button', 'saved-chat-open') as HTMLButtonElement;
    button.type = 'button';
    add(button, 'span', 'saved-chat-title', title || 'Chat without a title');
    add(button, 'span', 'saved-chat-about', updatedAt === null ? 'No date given' : time.format(updatedAt));
    button.addEventListener('click', () => { void openChat(id, agentName); });
}

/** `chatId` says which agent and which folder. */
export async function showAgentChats(chatId: string, agentName: string): Promise<void> {
    closeDialog();
    const overlay = createDialogOverlay();
    const box = add(overlay, 'div', 'dialog-box dialog-choice saved-chats');
    const title = `Chats that ${agentName} keeps`;
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', title);
    box.tabIndex = -1;
    add(box, 'h3', 'dialog-choice-title', title);
    const status = add(box, 'p', 'dialog-choice-message', `Asking ${agentName}...`);
    status.setAttribute('role', 'status');

    overlay.addEventListener('click', (event) => { if (event.target === overlay) closeDialog(); });
    const handleEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') closeDialog(); };
    document.addEventListener('keydown', handleEscape);
    ensureDialogAnimations();
    setActiveDialog({ overlay, handleEscape });
    document.body.appendChild(overlay);
    box.focus();

    try {
        const { chats, hasMore, folder } = await window.dram.chats.listFromAgent(chatId);
        status.textContent = chats.length === 0
            ? `${agentName} has no other chats in ${folder}.`
            : `These were started outside DRAM, in ${folder}. Close a chat there before you open it here, so that only one of them writes in it.`;
        const list = add(box, 'ul', 'saved-chats-list');
        for (const chat of chats) addRow(list, chat, agentName);
        if (hasMore) add(box, 'p', 'saved-chat-about', 'There are more. Only the ones that the agent gave first are shown.');
    } catch (err) {
        status.textContent = plainError(err);
    }
}
