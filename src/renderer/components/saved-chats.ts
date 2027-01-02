/** The list of every chat that DRAM keeps, to find one, open it again or delete it. */
import type { ChatMatch, ChatRecord } from '../../shared/types/chat.js';
import { engineOf, getEngines } from '../modules/chat-engines.js';
import { findChats, listChats, reopen } from '../modules/chats.js';
import { humanizeError } from '../modules/errors.js';
import { state } from '../modules/state.js';
import { switchTab } from '../modules/tabs.js';
import { showAgentChats } from './agent-chats.js';
import { closeDialog, setActiveDialog } from './dialog-state.js';
import { showToast } from './dialog-toast.js';
import { add, createDialogOverlay, ensureDialogAnimations } from './dialog-utils.js';
import { askToDeleteChat } from './worktree-dialogs.js';

const time = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
/** Long enough for the next letter to arrive first. */
const TYPING_MS = 150;
/** Most searches end before this, and then the words would only flash. */
const SLOW_MS = 400;
const report = (err: unknown) => { showToast({ message: humanizeError(err), type: 'error' }); };

async function openChat(id: string) {
    closeDialog();
    if (await reopen(id)) switchTab(id);
}

async function askToDelete(chat: ChatRecord, question: string) {
    await askToDeleteChat(chat);
    await showSavedChats(question);
}

/** `match` has the place in the chat that the search found. */
function addRow(list: HTMLElement, chat: ChatRecord, match: ChatMatch | undefined, question: string) {
    const row = add(list, 'li', 'saved-chat');
    const openButton = add(row, 'button', 'saved-chat-open') as HTMLButtonElement;
    openButton.type = 'button';
    add(openButton, 'span', 'saved-chat-title', chat.title);
    const agent = getEngines().find(({ id }) => id === chat.engineId)?.name;
    add(openButton, 'span', 'saved-chat-about', [time.format(chat.updatedAt), agent, chat.worktree ? `Separate copy of ${chat.worktree.folder}` : chat.folder].filter(Boolean).join(' · '));
    // That place is folded up in the chat, so say where to look.
    if (match?.words) add(openButton, 'span', 'saved-chat-words', match.isWork ? `In the agent's work: ${match.words}` : match.words);
    openButton.addEventListener('click', () => { openChat(chat.id).catch(report); });

    const deleteButton = add(row, 'button', 'saved-chat-delete', 'Delete') as HTMLButtonElement;
    deleteButton.type = 'button';
    deleteButton.setAttribute('aria-label', `Delete ${chat.title}`);
    deleteButton.addEventListener('click', () => { askToDelete(chat, question).catch(report); });
}

/** Fills the list again after each change of the question. */
function addSearch(box: HTMLElement, chats: ChatRecord[], question: string): HTMLInputElement {
    const search = add(box, 'input', 'mono-input saved-chats-search') as HTMLInputElement;
    Object.assign(search, { type: 'search', maxLength: 200, placeholder: 'Search words, titles, agents and folders', value: question });
    search.setAttribute('aria-label', 'Search the saved chats');
    const status = add(box, 'p', 'saved-chats-status');
    status.setAttribute('role', 'status');
    const list = add(box, 'ul', 'saved-chats-list');

    let asked = 0;
    let slow: ReturnType<typeof setTimeout>;
    const fill = async () => {
        const mine = ++asked;
        const text = search.value.trim();
        clearTimeout(slow);
        if (text) slow = setTimeout(() => { status.textContent = 'Searching...'; }, SLOW_MS);
        const matches = text ? await findChats(text).finally(() => { if (mine === asked) clearTimeout(slow); }) : null;
        const found = matches && new Map(matches.map((match) => [match.id, match]));
        // A later question was answered first.
        if (mine !== asked) return;
        const shown = found ? chats.filter(({ id }) => found.has(id)) : chats;
        list.replaceChildren();
        for (const chat of shown) addRow(list, chat, found?.get(chat.id), text);
        status.textContent = found && shown.length === 0 ? 'No saved chat has all of these words.' : `${shown.length} ${shown.length === 1 ? 'chat' : 'chats'}${found ? ' found' : ''}`;
    };
    let timer: ReturnType<typeof setTimeout>;
    search.addEventListener('input', () => {
        clearTimeout(timer);
        timer = setTimeout(() => { fill().catch(report); }, TYPING_MS);
    });
    fill().catch(report);
    return search;
}

export async function showSavedChats(question = ''): Promise<void> {
    const chats = (await listChats()).sort((a, b) => b.updatedAt - a.updatedAt);
    closeDialog();
    const overlay = createDialogOverlay();
    const box = add(overlay, 'div', 'dialog-box dialog-choice saved-chats');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', 'Saved chats');
    add(box, 'h3', 'dialog-choice-title', 'Saved chats');
    const search = addSearch(box, chats, question);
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
    search.focus();
}
