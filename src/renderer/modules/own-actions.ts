/** DRAM's own commands. They are registered in the same way as any other part's. */
import { layoutChange, ZOOM } from '../../shared/layout.js';
import { SKILL_SHAPE } from '../../shared/reply-proposals.js';
import { showAgents } from '../components/agents-window.js';
import { openFirstStart } from '../components/first-start.js';
import { askMemoryLine } from '../components/memory-dialog.js';
import { putInMessage } from '../components/message-box.js';
import { showPalette } from '../components/palette.js';
import { showSavedChats } from '../components/saved-chats.js';
import { askToRestart } from '../components/settings/layout.js';
import { registerActions } from './actions.js';
import type { Action } from './actions.js';
import { elements } from './elements.js';
import { showChat } from './side-panels.js';
import { state } from './state.js';
import { createNewTab, removeTab, switchTab } from './tabs.js';
import { themesNow } from './theme.js';
import { isWaiting } from './turns.js';
import { yoursNow } from './yours.js';

const find = (selector: string) => document.querySelector<HTMLButtonElement>(selector);

/** Does what the button does, and only while that button is there and can be pressed. */
const pressing = (selector: string, before?: () => void): Pick<Action, 'isReady' | 'run'> => ({
    isReady: () => find(selector)?.disabled === false,
    run: () => {
        before?.();
        find(selector)?.click();
    }
});

function nextChat(step: 1 | -1): void {
    const ids = state.sessions.map(({ id }) => id);
    showChat();
    switchTab(ids[(ids.indexOf(state.currentSessionId) + step + ids.length) % ids.length]);
}

/** One step of ten percent, without the small errors of adding 0.1. */
export const nextZoom = (zoom: number, step: 1 | -1): number => Math.min(ZOOM.max, Math.max(ZOOM.min, Math.round((zoom + step * ZOOM.step) * 10) / 10));
const setZoom = (zoom: number) => window.dram.yours.save('layout', ...layoutChange('zoom', zoom));

const chats = (): Action[] => {
    const hasMore = () => state.sessions.length > 1;
    return [
        { id: 'new-chat', title: 'New chat', group: 'Chat', keys: 'Ctrl+N', run: () => { showChat(); createNewTab(); } },
        { id: 'close-chat', title: 'Close this chat', group: 'Chat', keys: 'Ctrl+W', words: 'tab', isReady: hasMore, run: () => removeTab(state.currentSessionId) },
        { id: 'next-chat', title: 'Next chat', group: 'Chat', keys: 'Ctrl+Tab', isReady: hasMore, run: () => nextChat(1) },
        { id: 'previous-chat', title: 'Previous chat', group: 'Chat', keys: 'Ctrl+Shift+Tab', isReady: hasMore, run: () => nextChat(-1) },
        { id: 'saved-chats', title: 'Find a saved chat', group: 'Chat', keys: 'Ctrl+Shift+F', words: 'search history', run: () => showSavedChats() },
        { id: 'write-message', title: 'Write a message', group: 'Chat', keys: 'Ctrl+L', words: 'focus', run: () => { showChat(); elements.messageInput?.focus(); } },
        {
            id: 'stop-answer', title: 'Stop the answer', group: 'Chat', words: 'cancel abort', isReady: () => isWaiting(state.currentSessionId),
            run: async () => (await import('./socket.js')).stopChat(state.currentSessionId)
        },
        { id: 'remember', title: 'Add a line to your memory', group: 'Chat', words: 'remember every agent note', run: () => askMemoryLine() },
        {
            id: 'make-skill', title: 'Ask for a skill from this chat', group: 'Chat', words: 'learn remember steps every agent',
            isReady: () => state.messages.some(({ role }) => role === 'assistant'),
            run: () => { showChat(); putInMessage(`Write a skill from the work in this chat, so that any agent can do it again. ${SKILL_SHAPE}`, 'The request is in the message box. Change it if you like, and send it.'); }
        },
        { id: 'attach-file', title: 'Attach a file', group: 'Chat', ...pressing('#btn-attach', showChat) },
        { id: 'set-check', title: 'Set when the work is done', group: 'Chat', words: 'done when check test command', ...pressing('.chat-bar-check', showChat) },
        { id: 'compare', title: 'Compare two agents', group: 'Chat', ...pressing('.chat-bar-compare', showChat) },
        { id: 'hand-over', title: 'Hand over or review', group: 'Chat', words: 'agent', ...pressing('.chat-bar-handover', showChat) },
        { id: 'bring-back', title: 'Bring back the work', group: 'Chat', words: 'separate copy worktree', ...pressing('.chat-bar-bring-back', showChat) },
        ...state.sessions.filter(({ id }) => id !== state.currentSessionId).map(({ id, name }): Action => ({ id: `chat:${id}`, title: name || 'Chat', group: 'Open chats', run: () => { showChat(); switchTab(id); } }))
    ];
};

const places = (): Action[] => [
    { id: 'show-chat', title: 'Show the chat', group: 'Go to', keys: 'Ctrl+1', run: showChat },
    { id: 'show-usage', title: 'Usage and costs', group: 'Go to', keys: 'Ctrl+2', ...pressing('#btn-show-usage') },
    { id: 'show-memory', title: 'One brain', group: 'Go to', keys: 'Ctrl+3', words: 'memory rules skills tools mcp', ...pressing('#btn-show-memory') },
    { id: 'show-settings', title: 'Settings', group: 'Go to', keys: 'Ctrl+,', ...pressing('#btn-show-settings') },
    { id: 'show-agents', title: 'Agents', group: 'Go to', words: 'engine backend add', run: () => showAgents() },
    { id: 'first-start', title: 'Choose an agent and a folder', group: 'Go to', words: 'first page start set up setup wizard onboarding', run: () => openFirstStart(false) },
    { id: 'chat-list', title: 'Show or hide the list of chats', group: 'Go to', keys: 'Ctrl+B', ...pressing('#btn-chat-list', showChat) },
    { id: 'voice', title: 'Talk', group: 'Go to', words: 'voice microphone', ...pressing('#btn-voice-toggle', showChat) },
    // A page that the engine in use does not have is hidden in the menu of Settings, and so it is not here.
    ...[...document.querySelectorAll<HTMLElement>('.dashboard-nav-item')].filter((item) => !item.hidden && getComputedStyle(item).display !== 'none').map((item): Action => ({
        id: `settings:${item.dataset.tab}`, title: `Settings: ${item.textContent}`, group: 'Settings',
        run: () => { find('#btn-show-settings')?.click(); item.click(); }
    }))
];

const looks = (): Action[] => {
    const { themes } = window.dram;
    const now = themesNow();
    const zoom = yoursNow()?.layout.value.zoom ?? 1;
    const isSafe = now?.readsFolder === false;
    return [
        { id: 'larger', title: 'Make everything larger', group: 'Look', keys: 'Ctrl+=', words: 'zoom in text size', isReady: () => !isSafe && zoom < ZOOM.max, run: () => setZoom(nextZoom(zoom, 1)) },
        { id: 'smaller', title: 'Make everything smaller', group: 'Look', keys: 'Ctrl+-', words: 'zoom out text size', isReady: () => !isSafe && zoom > ZOOM.min, run: () => setZoom(nextZoom(zoom, -1)) },
        { id: 'normal-size', title: 'Normal size', group: 'Look', keys: 'Ctrl+0', words: 'zoom reset', isReady: () => !isSafe && zoom !== 1, run: () => setZoom(1) },
        { id: 'reset-theme', title: 'DRAM’s own look again', group: 'Look', keys: 'Ctrl+Alt+0', words: 'reset theme', isAlways: true, run: () => themes.reset() },
        ...(now?.themes ?? []).filter(({ id, mistake }) => !mistake && id !== now!.chosen).map(({ id, name }): Action => ({ id: `theme:${id}`, title: `Try the theme ${name}`, group: 'Look', run: () => themes.try(id) })),
        isSafe
            ? { id: 'leave-safe-mode', title: 'Restart with your own files', group: 'DRAM', words: 'safe mode', run: askToRestart }
            : { id: 'safe-mode', title: 'Restart in safe mode', group: 'DRAM', words: 'without themes shortcuts layout commands panels', run: askToRestart }
    ];
};

export function registerOwnActions(): void {
    registerActions('palette', () => [{ id: 'commands', title: 'Show all commands', group: 'DRAM', keys: 'Ctrl+K', words: 'palette', run: showPalette }]);
    registerActions('chats', chats);
    registerActions('places', places);
    registerActions('look', looks);
}
