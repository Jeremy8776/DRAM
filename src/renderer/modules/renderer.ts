/**
 * DRAM Message Rendering Logic
 */
import { hasLasting } from '../../shared/message-parts.js';
import { drawRows } from '../components/work-rows.js';
import { escapeHtml, formatCost } from './utils.js';
import { state } from './state.js';
import { elements } from './elements.js';
import { renderMarkdown } from './markdown.js';
import { noticeHtml, noticeTone } from './notice-text.js';
import { announceActivity } from './chat-activity.js';
import { rememberChat } from './chats.js';
import { engineOf } from './chat-engines.js';
import { goToEnd, keepEnd } from './list-end.js';
import { isShown, listOf, shownPanes } from './panes.js';
import { closeWork, openWork } from './work-drawer.js';
import { workLabel } from './work-text.js';
import { filesText } from './changes-text.js';
let codeBlockCounter = 0;
const MAX_CODE_BLOCK_REGISTRY = 600;
const codeBlockRegistry = new Map();
const boundLists = new WeakSet();

/** The chat that holds a message. */
const chatOf = (msg) => state.sessions.find(({ messages }) => messages.includes(msg))?.id ?? state.currentSessionId;

const labelOf = (name) => `<span class="system-label speaker">${escapeHtml(name)} // </span>`;

/** Who speaks. A failure is told by DRAM, and the agent says the rest. Its name is the one in the waiting line. */
function speakerLabel(msg) {
    if (msg.role === 'note') return '';
    if (msg.role === 'user') return '<span class="system-label">USER // </span>';
    return labelOf((!msg.meta?.failed && engineOf(chatOf(msg))?.name) || 'DRAM');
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

function normalizeLanguageTag(language) {
    const lower = String(language || '').trim().toLowerCase();
    if (!lower) return 'text';
    if (lower === 'py') return 'python';
    if (lower === 'js') return 'javascript';
    if (lower === 'ts') return 'typescript';
    if (lower === 'sh' || lower === 'shell') return 'bash';
    if (lower === 'yml') return 'yaml';
    return lower;
}

function languageLabel(language) {
    const value = normalizeLanguageTag(language);
    if (value === 'text') return 'code';
    return value;
}

function registerCodeBlock(language, content) {
    const codeId = `code-${++codeBlockCounter}`;
    if (codeBlockRegistry.size >= MAX_CODE_BLOCK_REGISTRY) {
        const first = codeBlockRegistry.keys().next().value;
        if (first) codeBlockRegistry.delete(first);
    }
    codeBlockRegistry.set(codeId, {
        language: normalizeLanguageTag(language),
        content: String(content || '')
    });
    return codeId;
}

async function openCodeBlockInCanvas(codeId, button = null) {
    const entry = codeBlockRegistry.get(codeId);
    if (!entry) return;
    const previousLabel = button ? button.textContent : '';
    if (button) {
        button.disabled = true;
        button.textContent = 'Opening...';
    }
    try {
        const { pushToCanvas } = await import('./canvas.js');
        if (entry.language === 'html') {
            await pushToCanvas(entry.content, { type: 'html' });
        } else {
            await pushToCanvas(entry.content, {
                type: 'code',
                language: entry.language
            });
        }
        if (button) {
            button.textContent = 'In Canvas';
        }
    } catch (err) {
        console.warn('[Renderer] Failed to open code block in canvas:', err?.message || err);
        if (button) {
            button.disabled = false;
            button.textContent = previousLabel || 'Open in Canvas';
        }
    }
}

function ensureCanvasCodeActionsBound(list) {
    if (boundLists.has(list)) return;
    list.addEventListener('click', (event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        const button = target.closest('.btn-open-canvas-code');
        if (!button) return;
        event.preventDefault();
        const codeId = String(button.getAttribute('data-code-id') || '').trim();
        if (!codeId) return;
        void openCodeBlockInCanvas(codeId, button);
    });
    boundLists.add(list);
}

function renderCodeBlock(language, code) {
    const lang = normalizeLanguageTag(language);
    const rawCode = String(code || '').replace(/\r\n/g, '\n');
    const lines = rawCode.split('\n');
    const previewLineCount = 10;
    const preview = lines.slice(0, previewLineCount).join('\n');
    const previewText = lines.length > previewLineCount ? `${preview}\n...` : preview;
    const safePreview = escapeHtml(previewText);
    const codeClass = lang ? `language-${lang.replace(/[^a-z0-9_-]/g, '')}` : '';
    const codeId = registerCodeBlock(lang, rawCode);
    const safeLanguageLabel = escapeHtml(languageLabel(lang));

    return `
<div class="code-block-canvas">
    <div class="code-block-toolbar">
        <span class="code-block-lang">${safeLanguageLabel}</span>
        <button type="button" class="btn-open-canvas-code" data-code-id="${codeId}">Open in Canvas</button>
    </div>
    <pre class="code-block-preview"><code class="${codeClass}">${safePreview}</code></pre>
    <div class="code-block-hint">Full code lives in Canvas (${lines.length} lines).</div>
</div>`;
}

/** Draws a message at the end of its chat, when that is on screen. */
export function renderMessage(msg) {
    const list = listOf(chatOf(msg));
    if (!list) return;
    ensureCanvasCodeActionsBound(list);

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

    const images = (msg.meta?.images || []).map(src => `<img class="message-image" src="${escapeHtml(src)}">`).join('');
    const roleLabel = speakerLabel(msg);

    // Use displayedContent if available (for TTS sync), otherwise full content
    const textToShow = (typeof msg.displayedContent === 'string' ? msg.displayedContent : msg.content) || '';

    div.innerHTML = `${images}<div class="message-content">${roleLabel}${renderMarkdown(textToShow.trim(), renderCodeBlock)}</div><div class="message-meta"></div>`;
    insertMessage(list, div);
    if (msg.usage) updateMessageCost(msg, msg.usage);
    updateChangesButton(msg);
    updateRecord(msg);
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

        // Use displayedContent if available
        const textToShow = (typeof msg.displayedContent === 'string' ? msg.displayedContent : msg.content) || '';

        if (contentEl) contentEl.innerHTML = `${speakerLabel(msg)}${renderMarkdown(textToShow.trim(), renderCodeBlock)}`;
        const list = div.parentElement;
        list.scrollTop = list.scrollHeight;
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
    if (div && drawRows(div, msg) && msg.streaming) goToEnd(div.parentElement);
    addMetaButton(msg, 'steps-button', workLabel(msg.parts), 'Show what the agent did', () => openWork(msg));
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
export function addMessageTo(sessionId, role, content, { streaming = false, scroll = true, meta = {}, parts = undefined, changes = undefined, runId = undefined } = {}) {
    const msg = { id: crypto.randomUUID(), runId, role, content, streaming, meta, parts, changes };
    state.sessions.find(({ id }) => id === sessionId)?.messages.push(msg);
    rememberChat(sessionId);
    announceActivity();
    if (isShown(sessionId)) {
        renderMessage(msg);
        const list = listOf(sessionId);
        if (scroll && list) list.scrollTop = list.scrollHeight;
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

    div.innerHTML = `
        <div class="message-content">
            ${labelOf(modelName)}
            <span class="typing-dots">
                <span class="dot"></span>
                <span class="dot"></span>
                <span class="dot"></span>
            </span>
            <span class="typing-text">thinking</span>
            <button class="btn-stop-generation" title="Stop generating">${getIcon('STOP')}</button>
        </div>
        <div class="message-meta">
            <span class="typing-status">generating response...</span>
        </div>
    `;

    // Wire up stop button
    const stopBtn = div.querySelector('.btn-stop-generation');
    if (stopBtn) {
        stopBtn.addEventListener('click', () => {
            cancelGeneration();
        });
    }

    list.appendChild(div);
    typingIndicators.set(list, div);
    list.scrollTop = list.scrollHeight;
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
        statusEl.textContent = isFallback ? `[RECOVERY] ${status}` : status;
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
