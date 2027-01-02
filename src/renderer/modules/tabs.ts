/**
 * DRAM - Tab System Module
 */
import { stopCheck } from './checks.js';
import { addSession, closeChat, deleteChat, newId, reopen, saveTabs } from './chats.js';
import { STATUS_TEXT } from './chat-status.js';
import { statusOfChat } from './chat-watch.js';
import { dropQuestions } from './questions.js';
import { state } from './state.js';
import { drawPanes, scrollPanes } from './renderer.js';
import { closeWork } from './work-drawer.js';
import { otherSide, sideName } from './pairs.js';
import { arrange, isShown } from './panes.js';
import { showRunActivity } from './chat-handler.js';
import { stopChat } from './socket.js';
import { isWorker, TEAM_EVENT } from './teams.js';
import { showTurn } from './turns.js';
import { escapeHtml } from './utils.js';

const elements = {
    tabsList: null,
    btnAddTab: null
};

export function initTabs() {
    elements.tabsList = document.getElementById('chat-tabs-list');
    elements.btnAddTab = document.getElementById('btn-add-tab');
    if (elements.btnAddTab) {
        elements.btnAddTab.addEventListener('click', () => {
            createNewTab();
        });
    }

    // Event Delegation for Tabs (Fixes CSP errors)
    if (elements.tabsList) {
        elements.tabsList.addEventListener('click', (e) => {
            const closeBtn = e.target.closest('.tab-close');
            const tab = e.target.closest('.chat-tab');

            if (closeBtn) {
                const sessionId = closeBtn.dataset.id;
                removeTab(sessionId, e);
            } else if (tab) {
                const sessionId = tab.dataset.id;
                switchTab(sessionId);
            }
        });

        elements.tabsList.addEventListener('dragstart', handleDragStart);
        elements.tabsList.addEventListener('dragover', handleDragOver);
        elements.tabsList.addEventListener('drop', handleDrop);
    }

    for (const name of ['dram:chat:changed', 'dram:chat:status', TEAM_EVENT]) window.addEventListener(name, renderTabs);
    window.dram.chats.onOpen((id) => { void openFromNotice(id); });
    switchTab(state.currentSessionId);
}

/** The user pressed a notification. Its chat may be closed by now. */
async function openFromNotice(id) {
    if (!await reopen(id)) return;
    document.getElementById('btn-show-chat')?.click();
    switchTab(id);
}

export function createNewTab() {
    const { id } = addSession(newId());
    switchTab(id);
    if (elements.tabsList) elements.tabsList.scrollLeft = elements.tabsList.scrollWidth;
}

export function switchTab(sessionId) {
    state.currentSessionId = sessionId;
    state.sessionKey = sessionId;
    saveTabs();
    const isNew = arrange();
    window.dispatchEvent(new CustomEvent('dram:session:changed', { detail: { sessionId } }));

    if (isNew) drawPanes();
    // The drawer is about the chat in use.
    else closeWork();
    showTurn();
    showRunActivity();
    renderTabs();
    if (isNew) scrollPanes();
}

/** Closes the tab. The chat stays in the list of saved chats. */
export function removeTab(sessionId, event = null) {
    if (event) event.stopPropagation();

    if (state.sessions.length <= 1) return; // Keep at least one

    const index = state.sessions.findIndex(s => s.id === sessionId);
    if (index === -1) return;

    // Nobody could see or stop an agent that goes on in a closed chat.
    stopCheck(sessionId);
    stopChat(sessionId);
    dropQuestions(sessionId);
    const wasActive = state.currentSessionId === sessionId;
    const wasShown = isShown(sessionId);
    const other = otherSide(sessionId);
    const [closed] = state.sessions.splice(index, 1);

    if (wasActive) {
        switchTab(other ?? state.sessions[Math.max(0, index - 1)].id);
    } else if (wasShown) {
        // The chat in use has the screen for itself now.
        switchTab(state.currentSessionId);
    } else {
        saveTabs();
        renderTabs();
    }
    closeChat(closed);
}

/** Closes the chat's tab, if it has one, and deletes what was said. */
export async function deleteTab(sessionId) {
    if (state.sessions.some(({ id }) => id === sessionId)) {
        if (state.sessions.length === 1) createNewTab();
        removeTab(sessionId);
    }
    await deleteChat(sessionId);
}

export function renderTabs() {
    if (!elements.tabsList) return;

    const mark = (status) => (status === 'idle' ? ''
        : `<span class="chat-mark ${status}" role="img" aria-label="${STATUS_TEXT[status]}" title="${STATUS_TEXT[status]}"></span>`);
    elements.tabsList.innerHTML = state.sessions.map((session, index) => (isWorker(session.id) && !isShown(session.id) ? '' : `
        <div class="chat-tab ${session.id === state.currentSessionId ? 'active' : isShown(session.id) ? 'beside' : ''}" 
             data-id="${escapeHtml(session.id)}"
             data-index="${index}"
             draggable="true">
            ${mark(statusOfChat(session.id))}<span class="tab-name">${escapeHtml(session.pair ? `${sideName(session.id)}: ${session.name}` : session.name)}</span>
            <span class="tab-close" data-id="${escapeHtml(session.id)}">
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="4">
                    <line x1="18" y1="6" x2="6" y2="18"></line>
                    <line x1="6" y1="6" x2="18" y2="18"></line>
                </svg>
            </span>
        </div>
    `)).join('');
}

let draggedTabIndex = null;

export function handleDragStart(e) {
    const tab = e.target.closest('.chat-tab');
    if (!tab) return;
    draggedTabIndex = parseInt(tab.dataset.index);
    e.dataTransfer.effectAllowed = 'move';
    tab.classList.add('dragging');
}

export function handleDragOver(e) {
    if (e.preventDefault) e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    return false;
}

export function handleDrop(e) {
    if (e.stopPropagation) e.stopPropagation();

    const targetTab = e.target.closest('.chat-tab');
    if (!targetTab) return;

    const targetIndex = parseInt(targetTab.dataset.index);

    if (draggedTabIndex !== null && draggedTabIndex !== targetIndex) {
        const [draggedSession] = state.sessions.splice(draggedTabIndex, 1);
        state.sessions.splice(targetIndex, 0, draggedSession);
        saveTabs();
        renderTabs();
    }

    draggedTabIndex = null;
    return false;
}

// Global expose for onclick handlers (though we now use event delegation)
window.dramTabs = {
    switchTab,
    removeTab
};






