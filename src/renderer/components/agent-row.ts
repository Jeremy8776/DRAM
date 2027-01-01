/**
 * What is inside the row of a subagent (components/work-rows.ts): what it was told, said and did, and its Stop button.
 *
 * Invariants:
 * - Each piece is drawn once, and again only when it changed, because a subagent can say thousands of words.
 * - Text from an agent is written as plain text, or goes through `renderMarkdown`, which makes it safe.
 */
import type { AgentPart, MessagePart } from '../../shared/types/message-parts.js';
import { isAtWork } from '../../shared/message-parts.js';
import { plainError } from '../modules/agent-text.js';
import { renderMarkdown } from '../modules/markdown.js';
import { shownPanes } from '../modules/panes.js';
import { mailLabel, rowBody, rowHint, rowLabel } from '../modules/row-text.js';
import { stopSubagent } from '../modules/session-info.js';
import { escapeHtml } from '../modules/utils.js';
import { describe } from '../modules/work-text.js';
import { add } from './dialog-utils.js';
import { showToast } from './dialog-toast.js';

export const codeBlock = (_language: string, code: string) => `<pre class="row-code"><code>${escapeHtml(code)}</code></pre>`;

/** This many pixels from the end still count as the end of the scroll. */
const NEAR_END = 24;

interface Piece {
    part: MessagePart;
    isOver: boolean;
    element: HTMLElement;
}
const drawn = new WeakMap<HTMLElement, { hint: HTMLElement; list: HTMLElement; pieces: Piece[] }>();

function drawPiece(part: MessagePart, isOver: boolean): HTMLElement {
    const element = document.createElement('div');
    const words = (label: string, text: string) => {
        if (label) add(element, 'div', 'agent-piece-label', label);
        add(element, 'div', 'work-row-text').innerHTML = renderMarkdown(text.trim(), codeBlock);
    };
    element.className = `agent-piece ${part.type}`;
    if (part.type === 'text') words('', part.text);
    else if (part.type === 'mail') words(mailLabel(part), part.text);
    else if (part.type === 'summary' || (part.type === 'plan' && part.text !== undefined)) words(rowLabel(part as Parameters<typeof rowLabel>[0], !isOver), rowBody(part as Parameters<typeof rowBody>[0]));
    else add(element, 'pre', 'agent-piece-work', describe(part, isOver));
    return element;
}

export function drawAgent(content: HTMLElement, agent: AgentPart): void {
    const isAtEnd = content.scrollHeight - content.scrollTop - content.clientHeight < NEAR_END;
    let known = drawn.get(content);
    if (!known) {
        known = { hint: add(content, 'p', 'work-row-hint agent-hint'), list: add(content, 'div', 'agent-pieces'), pieces: [] };
        drawn.set(content, known);
    }
    const { hint, list, pieces } = known;
    hint.textContent = [rowHint(agent), agent.shortened ? 'The start of its work is too long to keep here.' : ''].filter(Boolean).join('\n');
    hint.hidden = hint.textContent === '';
    // Nobody knows the end of a step that ran when the news stopped.
    const isOver = !isAtWork(agent);
    agent.parts.forEach((part, i) => {
        const before = pieces[i];
        if (before?.part === part && before.isOver === isOver) return;
        const element = drawPiece(part, isOver);
        if (before) before.element.replaceWith(element);
        else list.append(element);
        pieces[i] = { part, isOver, element };
    });
    for (const { element } of pieces.splice(agent.parts.length)) element.remove();
    if (isAtEnd) content.scrollTop = content.scrollHeight;
}

/** Beside the head, so that a press on it does not open the row. */
export function drawStop(row: HTMLElement, agent: AgentPart): void {
    const before = row.querySelector<HTMLButtonElement>('.agent-stop');
    if (!agent.canStop || agent.state === 'idle') {
        before?.remove();
        return;
    }
    if (before) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'agents-link agent-stop';
    button.textContent = 'Stop';
    button.setAttribute('aria-label', `Stop the subagent ${agent.title}`.trim());
    button.addEventListener('click', () => {
        const chatId = shownPanes().find(({ list }) => list.contains(row))?.chatId;
        if (!chatId) return;
        button.disabled = true;
        // When it stops, the button goes away. Until then, the user may ask once more.
        stopSubagent(chatId, agent.id).catch((err) => showToast({ message: plainError(err), type: 'error' })).finally(() => { button.disabled = false; });
    });
    row.querySelector('.work-row-head')!.after(button);
}
