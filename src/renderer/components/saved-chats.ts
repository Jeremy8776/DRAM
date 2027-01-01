/** The list of every chat that DRAM keeps, to open one again or delete it. */
import type { ChatRecord } from '../../shared/types/chat.js';
import { engineOf, getEngines } from '../modules/chat-engines.js';
import { listChats, reopen } from '../modules/chats.js';
import { humanizeError } from '../modules/errors.js';
import { state } from '../modules/state.js';
import { deleteTab, switchTab } from '../modules/tabs.js';
import { showAgentChats } from './agent-chats.js';
import { closeDialog, setActiveDialog } from './dialog-state.js';
import { showToast } from './dialog-toast.js';
import { add, createDialogOverlay, ensureDialogAnimations } from './dialog-utils.js';
import { showConfirmDialog } from './dialog.js';

const time = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const report = (err: unknown) => { showToast({ message: humanizeError(err), type: 'error' }); };

async function openChat(id: string) {
    closeDialog();
    if (await reopen(id)) switchTab(id);
}

async function askToDelete({ id, title }: ChatRecord) {
    const isSure = await showConfirmDialog({
        title: 'Delete this chat?',
        message: `"${title}" will be gone for good. Files that the agent made stay where they are.`,
        type: 'danger', confirmText: 'Delete', cancelText: 'Keep'
    });
    if (isSure) await deleteTab(id);
    await showSavedChats();
}

function addRow(list: HTMLElement, chat: ChatRecord) {
    const row = add(list, 'li', 'saved-chat');
    const openButton = add(row, 'button', 'saved-chat-open') as HTMLButtonElement;
    openButton.type = 'button';
    add(openButton, 'span', 'saved-chat-title', chat.title);
    const agent = getEngines().find(({ id }) => id === chat.engineId)?.name;
    add(openButton, 'span', 'saved-chat-about', [time.format(chat.updatedAt), agent, chat.folder].filter(Boolean).join(' · '));
    openButton.addEventListener('click', () => { openChat(chat.id).catch(report); });

    const deleteButton = add(row, 'button', 'saved-chat-delete', 'Delete') as HTMLButtonElement;
    deleteButton.type = 'button';
    deleteButton.setAttribute('aria-label', `Delete ${chat.title}`);
    deleteButton.addEventListener('click', () => { askToDelete(chat).catch(report); });
}

export async function showSavedChats(): Promise<void> {
    const chats = (await listChats()).sort((a, b) => b.updatedAt - a.updatedAt);
    closeDialog();
    const overlay = createDialogOverlay();
    const box = add(overlay, 'div', 'dialog-box dialog-choice saved-chats');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', 'Saved chats');
    box.tabIndex = -1;
    add(box, 'h3', 'dialog-choice-title', 'Saved chats');
    const list = add(box, 'ul', 'saved-chats-list');
    for (const chat of chats) addRow(list, chat);
    const chatId = state.currentSessionId;
    const agent = engineOf(chatId);
    if (agent?.listsChats) {
        const more = add(add(box, 'div', 'dialog-choice-buttons'), 'button', 'dialog-choice-button', `Open a chat from ${agent.name}...`) as HTMLButtonElement;
        more.type = 'button';
        more.addEventListener('click', () => { void showAgentChats(chatId, agent.name); });
    }

    overlay.addEventListener('click', (event) => { if (event.target === overlay) closeDialog(); });
    const handleEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') closeDialog(); };
    document.addEventListener('keydown', handleEscape);
    ensureDialogAnimations();
    setActiveDialog({ overlay, handleEscape });
    document.body.appendChild(overlay);
    box.focus();
}
