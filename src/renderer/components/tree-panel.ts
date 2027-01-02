/**
 * The panel with the tree of chats: what was asked in this chat, in the ones it came from, and in the ones that came from
 * those. A press goes to that message, and "Branch" goes on from there.
 *
 * Invariants:
 * - Everything is written as plain text, because it comes from chats.
 * - A chat hangs under the turn after which it left the one above it.
 */
import type { ChatTree, TreeChat } from '../../shared/types/handover.js';
import { plainError } from '../modules/agent-text.js';
import { turnStart } from '../modules/branches.js';
import { reopen } from '../modules/chats.js';
import { listOf } from '../modules/panes.js';
import { closeOtherPanels, registerSidePanels } from '../modules/side-panels.js';
import { state } from '../modules/state.js';
import { switchTab } from '../modules/tabs.js';
import { aboutChat, aboutTurn, treeStatus } from '../modules/tree-text.js';
import { showToast } from './dialog-toast.js';
import { add } from './dialog-utils.js';

const COMMAND = 'show-tree';
/** News about one chat often comes in a row. */
const SETTLE_MS = 150;
const MARK_MS = 1600;

const panel = () => document.getElementById('tree-panel');

/** The chat whose tree is shown. Null when the panel is closed. */
let shownFor: string | null = null;
/** Tells a late answer that the panel shows something else now. */
let asked = 0;
let opener: HTMLElement | null = null;
let waiting: ReturnType<typeof setTimeout> | undefined;

// ---- Opening and closing ---------------------------------------------------

export async function openTree(chatId: string): Promise<void> {
    const box = panel();
    if (!box) return;
    closeOtherPanels(COMMAND);
    if (shownFor === null) opener = document.activeElement as HTMLElement | null;
    box.classList.remove('collapsed');
    await load(chatId);
    box.focus();
}

export function closeTree({ giveFocusBack = true } = {}): void {
    if (shownFor === null) return;
    shownFor = null;
    asked++;
    clearTimeout(waiting);
    const box = panel();
    box?.classList.add('collapsed');
    box?.replaceChildren();
    if (giveFocusBack && opener?.isConnected) opener.focus();
    opener = null;
}

export const toggleTree = (chatId: string): void => { if (shownFor === null) void openTree(chatId); else closeTree(); };

// ---- Going to a place ------------------------------------------------------

/** Opens the chat, also when its tab was closed, and shows what was asked in this turn. */
async function goTo(chatId: string, turn: number | null): Promise<void> {
    if (!await reopen(chatId)) {
        showToast({ message: 'This chat was deleted.', type: 'error' });
        return;
    }
    if (state.currentSessionId !== chatId) switchTab(chatId);
    const session = state.sessions.find(({ id }) => id === chatId);
    const msg = turn === null ? null : turnStart(session?.messages ?? [], turn);
    const place = msg && listOf(chatId)?.querySelector<HTMLElement>(`[data-id="${msg.id}"]`);
    if (!place) return;
    place.scrollIntoView({ block: 'start' });
    place.classList.add('is-found');
    setTimeout(() => place.classList.remove('is-found'), MARK_MS);
}

async function branchAt(chatId: string, at: number): Promise<void> {
    if (!await reopen(chatId)) return;
    const { showBranch } = await import('./branch-dialog.js');
    await showBranch(chatId, at);
}

// ---- Drawing ---------------------------------------------------------------

function addButton(parent: HTMLElement, name: string, key: string, onPress: () => Promise<void>): HTMLButtonElement {
    const button = add(parent, 'button', name) as HTMLButtonElement;
    button.type = 'button';
    button.dataset.key = key;
    button.addEventListener('click', () => { onPress().catch((err) => showToast({ message: plainError(err), type: 'error' })); });
    return button;
}

function addChat(parent: HTMLElement, chat: TreeChat): void {
    const item = add(parent, 'li', 'tree-chat');
    const head = addButton(item, 'tree-name', chat.id, () => goTo(chat.id, null));
    if (chat.id === shownFor) head.setAttribute('aria-current', 'true');
    add(head, 'span', 'tree-title', chat.title).title = chat.title;
    add(head, 'span', 'tree-about', aboutChat(chat));
    const turns = add(item, 'ol', 'tree-turns');
    const addBranches = (at: number, place: HTMLElement) => {
        const here = chat.branches.filter((each) => each.at === at);
        if (here.length === 0) return;
        const list = add(place, 'ul', 'tree-branches');
        for (const each of here) addChat(list, each);
    };
    // A branch from before the first turn has no turn to hang under.
    if (chat.branches.some(({ at }) => at === 0)) addBranches(0, add(turns, 'li', 'tree-turn'));
    chat.turns.forEach((turn, at) => {
        const row = add(turns, 'li', 'tree-turn');
        const line = add(row, 'div', 'tree-line');
        const words = aboutTurn(turn, at === 0, chat.kind);
        const go = addButton(line, 'tree-words', `${chat.id} ${at}`, () => goTo(chat.id, at));
        go.textContent = words;
        go.title = words;
        if (chat.kind !== 'review' && turn.isAnswered) {
            const branch = addButton(line, 'work-button tree-branch', `${chat.id} ${at} branch`, () => branchAt(chat.id, at + 1));
            branch.textContent = 'Branch';
            branch.title = 'Go on from the answer to this, in a new chat';
            branch.setAttribute('aria-label', `Branch after: ${words}`);
        }
        addBranches(at + 1, row);
    });
}

function draw(box: HTMLElement, tree: ChatTree | null, message: string, isBad = false): void {
    const focused = box.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.key : undefined;
    const scroll = box.querySelector('.tree-body')?.scrollTop ?? 0;
    box.replaceChildren();
    const header = add(box, 'div', 'canvas-panel-header');
    add(header, 'h2', 'canvas-panel-title', 'Tree of chats');
    const close = add(header, 'button', 'canvas-header-btn', '×') as HTMLButtonElement;
    Object.assign(close, { type: 'button', title: 'Close' });
    close.setAttribute('aria-label', 'Close the tree of chats');
    close.addEventListener('click', () => closeTree());
    const body = add(box, 'div', 'changes-body tree-body');
    const status = add(body, 'p', 'agents-status', message);
    status.setAttribute('role', 'status');
    if (isBad) status.dataset.tone = 'bad';
    if (!tree) return;
    addChat(add(body, 'ul', 'tree'), tree.root);
    body.scrollTop = scroll;
    if (focused) [...body.querySelectorAll<HTMLElement>('[data-key]')].find(({ dataset }) => dataset.key === focused)?.focus();
}

async function load(chatId: string): Promise<void> {
    const box = panel();
    if (!box) return;
    const isNew = shownFor !== chatId;
    shownFor = chatId;
    const mine = ++asked;
    if (isNew && !box.querySelector('.tree')) draw(box, null, 'Reading the chats.');
    try {
        const tree = await window.dram.handover.tree(chatId);
        if (mine === asked) draw(box, tree, treeStatus(tree.root, tree.isStartGone));
    } catch (err) {
        if (mine === asked) draw(box, null, plainError(err), true);
    }
}

/** What was said is saved a moment after it is on screen. */
function follow(): void {
    if (shownFor === null) return;
    clearTimeout(waiting);
    waiting = setTimeout(() => { if (shownFor !== null) void load(state.currentSessionId); }, SETTLE_MS);
}

export function initTreePanel(): void {
    registerSidePanels('tree', () => [{
        id: COMMAND,
        title: 'Show the tree of chats',
        group: 'Chat',
        keys: 'Ctrl+Shift+Y',
        words: 'branch history jump back session fork',
        isOpen: () => shownFor !== null,
        open: () => openTree(state.currentSessionId),
        close: (isReplaced) => closeTree({ giveFocusBack: !isReplaced })
    }]);
    panel()?.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        closeTree();
    });
    for (const name of ['dram:session:changed', 'dram:chat:changed', 'dram:chat:status']) window.addEventListener(name, follow);
}
