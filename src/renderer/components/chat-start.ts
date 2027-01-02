/**
 * What an empty chat shows: who listens, where the work happens, and what can be done from here. Also the words in the
 * empty message box.
 *
 * Invariant: it offers only what works with the agent of this chat, and says how to get the rest.
 */
import { engineIdOf, engineOf } from '../modules/chat-engines.js';
import { getDefaultFolder } from '../modules/chats.js';
import { startsFor, startText } from '../modules/chat-start-text.js';
import type { Start } from '../modules/chat-start-text.js';
import { humanizeError } from '../modules/errors.js';
import { state } from '../modules/state.js';
import { showAgents } from './agents-window.js';
import { showToast } from './dialog-toast.js';
import { add } from './dialog-utils.js';
import { showPalette } from './palette.js';
import { showSavedChats } from './saved-chats.js';

const ACTS: Record<Start['id'], () => unknown> = {
    agent: () => showAgents(),
    team: async () => (await import('./team-dialog.js')).showTeamDialog(state.currentSessionId),
    saved: () => showSavedChats(),
    commands: () => showPalette()
};

function render(): void {
    const chat = state.sessions.find(({ id }) => id === state.currentSessionId);
    const engine = chat ? engineOf(chat.id) : undefined;
    const box = document.getElementById('message-input') as HTMLTextAreaElement | null;
    if (box) box.placeholder = engine ? `Message ${engine.name}` : 'Write a message';
    const place = document.getElementById('hero-start');
    if (!place || !chat) return;
    const focused = (document.activeElement as HTMLElement | null)?.dataset?.start;
    const isGone = !engine && engineIdOf(chat.id) !== null;
    place.replaceChildren();
    add(place, 'h2', 'chat-start-title', startText(engine ?? null, chat.worktree?.folder || chat.folder || getDefaultFolder(), isGone));
    const list = add(place, 'div', 'chat-starts');
    for (const { id, title, about } of startsFor(engine ?? null)) {
        const button = add(list, 'button', 'chat-start') as HTMLButtonElement;
        button.type = 'button';
        button.dataset.start = id;
        add(button, 'span', 'chat-start-name', title);
        add(button, 'span', 'chat-start-about', about);
        button.addEventListener('click', () => {
            Promise.resolve().then(ACTS[id]).catch((err) => showToast({ message: humanizeError(err), type: 'error' }));
        });
        if (id === focused) button.focus();
    }
}

export function initChatStart(): void {
    for (const name of ['dram:session:changed', 'dram:chat:changed']) window.addEventListener(name, render);
    render();
}
