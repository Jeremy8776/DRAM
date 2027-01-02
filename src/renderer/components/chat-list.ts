/**
 * The open chats beside the page, with the ones that need the user first. The tabs keep the user's own order.
 *
 * Invariants:
 * - The number of chats that need the user is on the chat button of the sidebar too, so it can be seen on every
 *   page and while the list is folded.
 * - A team is one row, the one of its lead. A worker has its own only while it needs the user or is on screen.
 * - In a wide window the user's layout says if the list is shown.
 * - In a narrow window the list lies over the chat, and starts folded.
 */
import { engineOf } from '../modules/chat-engines.js';
import { needsUser, sortByNeed, STATUS_TEXT } from '../modules/chat-status.js';
import type { ChatStatus } from '../modules/chat-status.js';
import { statusOfChat } from '../modules/chat-watch.js';
import { state } from '../modules/state.js';
import { switchTab } from '../modules/tabs.js';
import { teamAbout } from '../modules/team-text.js';
import { isWorker, membershipOf, TEAM_EVENT } from '../modules/teams.js';
import { keepLayout, layoutNow, YOURS_EVENT } from '../modules/yours.js';
import { add } from './dialog-utils.js';

interface ListedChat {
    id: string;
    name: string;
    status: ChatStatus;
}

const NARROW = '(max-width: 860px)';
const GROUPS: { title: string; has(status: ChatStatus): boolean }[] = [
    { title: 'Needs you', has: needsUser },
    { title: 'Finished', has: (status) => status === 'finished' },
    { title: 'Working', has: (status) => status === 'working' },
    { title: 'Idle', has: (status) => status === 'idle' }
];

let narrow: MediaQueryList;
/** Only for a narrow one. */
let isOverChat = false;

const list = () => document.getElementById('chat-list')!;
const isShown = () => (narrow.matches ? isOverChat : layoutNow().chatList);

function addRow(parent: HTMLElement, { id, name, status }: ListedChat): void {
    const row = add(add(parent, 'li', ''), 'button', 'chat-row') as HTMLButtonElement;
    row.type = 'button';
    row.dataset.id = id;
    if (id === state.currentSessionId) row.setAttribute('aria-current', 'true');
    add(row, 'span', `chat-mark ${status}`).setAttribute('aria-hidden', 'true');
    const words = add(row, 'span', 'chat-row-words');
    add(words, 'span', 'chat-row-name', name).title = name;
    const member = membershipOf(id);
    const now = !member ? STATUS_TEXT[status] : member.task ? (member.task.state === 'stuck' && !member.isPast ? 'Stuck' : STATUS_TEXT[status]) : status === 'blocked' ? STATUS_TEXT[status] : teamAbout(member.team);
    const about = [now, engineOf(id)?.name, member?.task ? 'in a team' : ''].filter(Boolean).join(' · ');
    if (about) add(words, 'span', 'chat-row-about', about);
}

function renderCount(count: number): void {
    const button = document.getElementById('btn-show-chat');
    const badge = document.getElementById('chat-count');
    if (!button || !badge) return;
    badge.textContent = count > 0 ? String(count) : '';
    badge.classList.toggle('hidden', count === 0);
    button.title = count > 0 ? `Chat (${count} ${count === 1 ? 'needs' : 'need'} you)` : 'Chat';
}

function render(): void {
    const chats = sortByNeed<ListedChat>(state.sessions.map(({ id, name }) => ({ id, name, status: statusOfChat(id) })));
    const count = chats.filter(({ status }) => needsUser(status)).length;
    renderCount(count);

    const isOpen = isShown();
    const toggle = document.getElementById('btn-chat-list');
    toggle?.setAttribute('aria-expanded', String(isOpen));
    if (toggle) toggle.title = isOpen ? 'Hide the list of chats' : 'Show the list of chats';
    const place = list();
    place.classList.toggle('hidden', !isOpen);
    if (!isOpen) return;

    const focused = place.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.id : undefined;
    place.replaceChildren();
    const head = add(place, 'div', 'chat-list-head');
    add(head, 'h2', '', 'Chats');
    add(head, 'span', 'chat-list-count', count > 0 ? `${count} ${count === 1 ? 'needs' : 'need'} you` : '').setAttribute('role', 'status');
    for (const { title, has } of GROUPS) {
        const members = chats.filter(({ id, status }) => has(status) && (!isWorker(id) || needsUser(status) || id === state.currentSessionId));
        if (members.length === 0) continue;
        add(place, 'h3', 'chat-list-group', title);
        const rows = add(place, 'ul', '');
        for (const chat of members) addRow(rows, chat);
    }
    if (focused) [...place.querySelectorAll<HTMLElement>('.chat-row')].find(({ dataset }) => dataset.id === focused)?.focus();
}

function toggleList(): void {
    if (narrow.matches) {
        isOverChat = !isOverChat;
        render();
    } else {
        void keepLayout('chatList', !layoutNow().chatList);
    }
}

export function initChatList(): void {
    narrow = window.matchMedia(NARROW);
    narrow.addEventListener('change', () => {
        isOverChat = false;
        render();
    });
    document.getElementById('btn-chat-list')?.addEventListener('click', toggleList);
    list().addEventListener('click', (event) => {
        const id = (event.target as HTMLElement).closest<HTMLElement>('.chat-row')?.dataset.id;
        if (!id) return;
        isOverChat = false;
        switchTab(id);
        render();
    });
    // The open list lies over its own button, so a press beside it closes it.
    document.addEventListener('pointerdown', (event) => {
        const target = event.target as HTMLElement;
        if (!narrow.matches || !isOverChat || target.closest('#chat-list, #btn-chat-list')) return;
        isOverChat = false;
        render();
    });
    list().addEventListener('keydown', (event) => {
        if (event.key !== 'Escape' || !narrow.matches) return;
        isOverChat = false;
        render();
        document.getElementById('btn-chat-list')?.focus();
    });
    for (const name of ['dram:chat:status', 'dram:chat:changed', 'dram:session:changed', TEAM_EVENT]) window.addEventListener(name, render);
    document.addEventListener(YOURS_EVENT, render);
    render();
}
