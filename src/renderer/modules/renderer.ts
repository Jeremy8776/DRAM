/**
 * DRAM Message Rendering Logic
 */
import { hasLasting } from '../../shared/message-parts.js';
import { splitProposals } from '../../shared/reply-proposals.js';
import { drawMemoryRows } from '../components/memory-rows.js';
import { drawSkillRows } from '../components/skill-rows.js';
import { drawRows } from '../components/work-rows.js';
import { escapeHtml, formatCost } from './utils.js';
import { state } from './state.js';
import { elements } from './elements.js';
import { bindCodeBlocks, renderCodeBlock } from './code-blocks.js';
import { renderMarkdown } from './markdown.js';
import { noticeHtml, noticeTone } from './notice-text.js';
import { announceActivity } from './chat-activity.js';
import { rememberChat } from './chats.js';
import { drawTold, makeBranchButton } from './branches.js';
import { readPictures } from './saved-images.js';
import { engineOf } from './chat-engines.js';
import { goToEnd, isAtEnd, keepEnd } from './list-end.js';
import { isShown, listOf, shownPanes } from './panes.js';
import { closeWork, openWork } from './work-drawer.js';
import { withReadableReport } from './team-text.js';
import { workLabel } from './work-text.js';
import { filesText } from './changes-text.js';

/** The chat that holds a message. */
const chatOf = (msg) => state.sessions.find(({ messages }) => messages.includes(msg))?.id ?? state.currentSessionId;

const labelOf = (name) => `<div class="message-speaker">${escapeHtml(name)}</div>`;

/**
 * Who speaks. A failure is told by DRAM, and the agent says the rest. Its name is the one in the waiting line.
 * The user's own words have a box, which only a screen reader needs to be told about.
 */
function speakerLabel(msg) {
    if (msg.role === 'note') return '';
    if (msg.role === 'user') return '<span class="sr-only">You said: </span>';
    return labelOf((!msg.meta?.failed && engineOf(chatOf(msg))?.name) || 'DRAM');
}

/** What an agent proposes, for the memory or as a skill, has rows of its own. `displayedContent` is for a voice that is behind. */
function shownText({ role, displayedContent, content, meta }) {
    const text = (typeof displayedContent === 'string' ? displayedContent : meta?.asked ?? content) || '';
    return role === 'assistant' ? withReadableReport(splitProposals(text).text) : text;
}

/** Changes a message on screen. The end of the chat stays in view. */
function change(msg, act) {
    const div = findOnScreen(msg);
    if (div) keepEnd(div.parentElement, () => act(div));
}

/** A message on screen, in whichever chat. */
function findOnScreen(msg) {
    for (const { list } of shownPanes()) {
        const div = list?.querySelector<HTMLElement>(`[data-id="${msg.id}"]`);
        if (div) return div;
    }
    return null;
}

/** Draws a message at the end of its chat, when that is on screen. */
export function renderMessage(msg) {
    const list = listOf(chatOf(msg));
    if (!list) return;
    bindCodeBlocks(list);

    const hero = document.getElementById('hero-welcome');
    if (hero) hero.classList.add('hidden');

    const div = document.createElement('div');
    div.className = `message ${msg.role}`;
    div.dataset.id = msg.id;

    if (msg.role === 'notice') {
        div.className += ` ${noticeTone(msg.meta.notice)}`;
        div.setAttribute('role', 'status');
        div.innerHTML = `<div class="message-content">${noticeHtml(msg.meta.notice, msg.meta.count)}</div>`;
        insertMessage(list, div);
        return;
    }

    const images = (msg.meta?.images || []).map(src => `<img class="message-image" alt="Image in this message" src="${escapeHtml(src)}">`).join('');
    const roleLabel = speakerLabel(msg);

    const textToShow = shownText(msg);

    div.innerHTML = `${roleLabel}${images}<div class="message-content">${renderMarkdown(textToShow.trim(), renderCodeBlock)}</div><div class="message-meta"></div>`;
    insertMessage(list, div);
    if (msg.usage) updateMessageCost(msg, msg.usage);
    updateChangesButton(msg);
    updateRecord(msg);
    drawTold(div, msg);
    const branch = makeBranchButton(msg, chatOf(msg));
    if (branch) div.querySelector('.message-meta')?.append(branch);
    if (!images && msg.meta?.imageFiles?.length) void drawSavedImages(msg, div);
}

/** The chat may have been drawn again while its images were read. Then the newer drawing gets its own. */
async function drawSavedImages(msg, drawn) {
    const pictures = await readPictures(chatOf(msg), msg.meta);
    change(msg, (div) => { if (div === drawn) div.querySelector('.message-content')?.before(...pictures); });
}

/** Above the typing indicator, so that its stop button stays in view while a long reply streams. */
function insertMessage(list, div) {
    const typing = typingIndicators.get(list);
    list.insertBefore(div, typing?.parentNode === list ? typing : null);
}

/** The same notice came again. */
export function drawNotice(msg) {
    const content = findOnScreen(msg)?.querySelector('.message-content');
    if (content) content.innerHTML = noticeHtml(msg.meta.notice, msg.meta.count);
}

export function updateMessageElement(msg) {
    const div = findOnScreen(msg);
    if (div) {
        const contentEl = div.querySelector('.message-content');

        const textToShow = shownText(msg);

        keepEnd(div.parentElement, () => {
            if (contentEl) contentEl.innerHTML = renderMarkdown(textToShow.trim(), renderCodeBlock);
        });
    }
}

export function updateMessageCost(msg, usage) {
    msg.usage = usage;
    change(msg, (div) => {
        const metaEl = div.querySelector('.message-meta');
        if (metaEl && usage) {
            const cost = usage.cost === null ? '<span class="tokens-badge">cost not reported</span>' : `<span class="cost-badge">${formatCost(usage.cost)}</span>`;
            const tokensStr = `${(usage.inputTokens || 0).toLocaleString()}+${(usage.outputTokens || 0).toLocaleString()} tokens`;
            metaEl.querySelectorAll('.cost-badge, .tokens-badge').forEach((badge) => badge.remove());
            // Null is not the same as none: the agent did not say.
            metaEl.insertAdjacentHTML('beforeend', usage.inputTokens === null
                ? '<span class="tokens-badge">usage not reported</span>'
                : `${cost}<span class="tokens-badge">${tokensStr}</span>`);
        }
    });
}

/** Says under a reply how many files changed in its turn, and opens them. */
export function updateChangesButton(msg) {
    if (!msg.changes) return;
    addMetaButton(msg, 'changes-button', `${filesText(msg.changes.files)} changed`, 'Show the changes, and undo them', () => {
        import('../components/changes-panel.js').then(({ openChanges }) => openChanges(chatOf(msg), msg.changes.id));
    });
}

/** Says under a reply how much was done for it, opens the record, and shows the parts that have a row of their own. */
export function updateRecord(msg) {
    const div = hasLasting(msg.parts) && findOnScreen(msg);
    if (div) keepEnd(div.parentElement, () => drawRows(div, msg));
    addMetaButton(msg, 'steps-button', workLabel(msg.parts), 'Show what the agent did', () => openWork(msg));
    change(msg, (message) => {
        void drawMemoryRows(message, msg);
        drawSkillRows(message, msg);
    });
}

function addMetaButton(msg, name, label, title, onPress) {
    if (!label) return;
    change(msg, (div) => {
        const metaEl = div.querySelector('.message-meta');
        if (!metaEl) return;
        let button = metaEl.querySelector(`.${name}`);
        if (!button) {
            button = document.createElement('button');
            button.type = 'button';
            button.className = `work-button ${name}`;
            button.title = title;
            button.addEventListener('click', onPress);
            metaEl.prepend(button);
        }
        button.textContent = label;
    });
}

export function addMessage(role, content, streaming = false, scroll = true, meta = {}) {
    return addMessageTo(state.currentSessionId, role, content, { streaming, scroll, meta });
}

/** Adds to one chat, and draws the message only when that chat is on screen. */
export function addMessageTo(sessionId, role, content, { streaming = false, scroll = true, meta = {}, parts = undefined, changes = undefined, usage = undefined, runId = undefined } = {}) {
    const msg = { id: crypto.randomUUID(), runId, role, content, streaming, meta, parts, changes, usage };
    state.sessions.find(({ id }) => id === sessionId)?.messages.push(msg);
    rememberChat(sessionId);
    announceActivity();
    if (isShown(sessionId)) {
        const list = listOf(sessionId);
        // What the user sends is where they want to be. Everything else leaves a reader in peace.
        const isWanted = scroll && list && (role === 'user' || isAtEnd(list));
        renderMessage(msg);
        if (isWanted) goToEnd(list);
    }
    return msg;
}

// ===== Typing Indicator =====
import { getIcon } from './icons.js';

/** By the list that shows it. */
const typingIndicators = new WeakMap();

export function showTypingIndicator(modelName = 'DRAM', chatId = state.currentSessionId) {
    const list = listOf(chatId);
    if (!list || typingIndicators.has(list)) return;

    const hero = document.getElementById('hero-welcome');
    if (hero) hero.classList.add('hidden');

    const div = document.createElement('div');
    div.className = 'message assistant typing';
    // Two chats can wait at once, and an id is for one element.
    if (!document.getElementById('typing-indicator')) div.id = 'typing-indicator';

    div.innerHTML = `${labelOf(modelName)}
        <div class="message-content">
            <span class="typing-dots"><span class="dot"></span><span class="dot"></span><span class="dot"></span></span>
            <span class="typing-status"></span>
            <button class="btn-stop-generation" title="Stop generating" aria-label="Stop generating">${getIcon('STOP')}</button>
        </div>
    `;

    // Wire up stop button
    const stopBtn = div.querySelector('.btn-stop-generation');
    if (stopBtn) {
        stopBtn.addEventListener('click', () => {
            cancelGeneration();
        });
    }

    keepEnd(list, () => list.appendChild(div));
    typingIndicators.set(list, div);
}

function cancelGeneration() {
    // Import dynamically to avoid circular dependency
    import('./socket.js').then(m => {
        if (m.cancelActiveRequest) {
            m.cancelActiveRequest();
        }
    });
}

function removeTyping(list) {
    typingIndicators.get(list)?.remove();
    typingIndicators.delete(list);
}

export function hideTypingIndicator(chatId = state.currentSessionId) {
    removeTyping(listOf(chatId));
}

export function updateTypingStatus(status, isFallback = false, chatId = state.currentSessionId) {
    const statusEl = typingIndicators.get(listOf(chatId))?.querySelector('.typing-status');
    if (statusEl) {
        statusEl.classList.toggle('fallback-active', isFallback);
        statusEl.textContent = status;
    }
}

export function clearMessages({ keepTyping = false } = {}) {
    state.messages = [];
    clearMessageView({ keepTyping });
}

/** Takes the messages of the chat in use off the screen. The chat keeps them. */
function clearMessageView({ keepTyping = false } = {}) {
    if (!keepTyping) closeWork();
    clearList(elements.messages, keepTyping);
}

function clearList(list, keepTyping = false) {
    // Selectively remove messages while keeping the hero structure
    if (!keepTyping) removeTyping(list);
    list.querySelectorAll('.message:not(.typing)').forEach((message) => message.remove());
    // DRAM's own notes are about the chat that was on screen.
    if (!keepTyping) list.querySelectorAll(':scope > .system-label').forEach((note) => note.remove());
    document.getElementById('hero-welcome')?.classList.remove('hidden');
}

/** Draws every chat on screen again, from what was said in it. */
export function drawPanes() {
    closeWork();
    const panes = shownPanes();
    for (const { list } of panes) clearList(list);
    for (const { chatId } of panes) state.sessions.find(({ id }) => id === chatId)?.messages.forEach((msg) => renderMessage(msg));
}

/** Goes to the last message of every chat on screen. */
export function scrollPanes() {
    for (const { list } of shownPanes()) list.scrollTop = list.scrollHeight;
}

function getAttachmentExtension(att) {
    const fromState = String(att?.extension || '').replace(/[^a-z0-9]/gi, '').toUpperCase();
    if (fromState) return fromState.slice(0, 6);
    const name = String(att?.name || '');
    const idx = name.lastIndexOf('.');
    if (idx > -1 && idx < name.length - 1) {
        return name.slice(idx + 1).replace(/[^a-z0-9]/gi, '').toUpperCase().slice(0, 6) || 'FILE';
    }
    return 'FILE';
}

function buildAttachmentFileSvg(extLabel = 'FILE') {
    const safeLabel = escapeHtml(String(extLabel || 'FILE').slice(0, 6));
    return `<svg class="preview-file-svg" viewBox="0 0 64 64" aria-hidden="true" focusable="false">
<path d="M14 6h26l10 10v42H14z" fill="none" stroke="currentColor" stroke-width="2"></path>
<path d="M40 6v10h10" fill="none" stroke="currentColor" stroke-width="2"></path>
<text x="32" y="44" text-anchor="middle">${safeLabel}</text>
</svg>`;
}

export function renderAttachmentPreview() {
    if (!elements.previewArea) return;
    elements.previewArea.classList.toggle('hidden', state.attachments.length === 0);
    elements.previewArea.innerHTML = '';
    state.attachments.forEach((att) => {
        const div = document.createElement('div');
        const isImage = typeof att?.data === 'string' && att.data.startsWith('data:image/');
        div.className = `preview-item ${isImage ? 'is-image' : 'is-file'}`;
        div.title = String(att?.name || 'attachment');

        if (isImage) {
            const image = document.createElement('img');
            image.className = 'preview-image';
            image.src = att.data;
            image.alt = String(att?.name || 'image');
            div.appendChild(image);
        } else {
            const fileIcon = document.createElement('div');
            fileIcon.className = 'preview-file-icon';
            fileIcon.innerHTML = buildAttachmentFileSvg(getAttachmentExtension(att));
            div.appendChild(fileIcon);

            const fileName = document.createElement('div');
            fileName.className = 'preview-file-name';
            fileName.textContent = String(att?.name || 'file');
            div.appendChild(fileName);
        }

        const removeBtn = document.createElement('button');
        removeBtn.className = 'btn-remove-attach';
        removeBtn.title = 'Remove';
        removeBtn.type = 'button';
        removeBtn.innerHTML = getIcon('CLOSE');
        removeBtn.addEventListener('click', () => {
            state.attachments = state.attachments.filter((a) => a.id !== att.id);
            renderAttachmentPreview();
        });
        div.appendChild(removeBtn);

        elements.previewArea.appendChild(div);
    });
}
import { updateModelStats } from './rate-limits.js';

export function updateInfobar(metadata = {}) {
    updateModelStats(metadata);
}



/**
 * Update the hero section with active capabilities (skills)
 * @param {Array} skills - List of skills from engine
 */
export function updateHeroCapabilities(skills) {
    const container = document.getElementById('hero-capabilities');
    if (!container) return;

    const activeSkills = skills.filter(s => s && s.enabled);
    if (activeSkills.length === 0) {
        container.classList.add('hidden');
        return;
    }

    container.classList.remove('hidden');
    container.innerHTML = activeSkills.map(sk => `
        <div class="capability-tag active" title="${escapeHtml(sk.description || '')}">
            <span class="dot"></span>
            ${escapeHtml(sk.name || sk.id)}
        </div>
    `).join('');
}
