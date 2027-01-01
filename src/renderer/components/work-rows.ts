/**
 * Rows in a reply for what the agent did beside its words, and that the user can open: a summary of older messages.
 * Everything else that it did is in the activity drawer (modules/work-drawer.ts).
 *
 * Invariants:
 * - A row that the user opened stays open while its content grows.
 * - Text from an agent is written as plain text, or goes through `renderMarkdown`, which makes it safe.
 * - A row is a button only when there is something to open.
 */
import type { LastingPart, MessagePart } from '../../shared/types/message-parts.js';
import { renderMarkdown } from '../modules/markdown.js';
import { rowBody, rowHint, rowLabel } from '../modules/row-text.js';
import { escapeHtml } from '../modules/utils.js';
import { add } from './dialog-utils.js';

interface Row {
    element: HTMLElement;
    part: LastingPart | null;
    isOpen: boolean;
}

/** By the element of the message, and then by the part. */
const drawn = new WeakMap<HTMLElement, Map<string, Row>>();

const isLasting = (part: MessagePart): part is LastingPart => part.type === 'summary';
const codeBlock = (_language: string, code: string) => `<pre class="row-code"><code>${escapeHtml(code)}</code></pre>`;

/** What came before the first word is shown above the words, once there are any. */
function placeFor(message: HTMLElement, parts: MessagePart[], part: LastingPart): HTMLElement {
    const isFirst = parts.findIndex(({ type }) => type === 'text') > parts.indexOf(part);
    const name = isFirst ? 'rows-above' : 'rows-below';
    const found = message.querySelector<HTMLElement>(`.${name}`);
    if (found) return found;
    const place = document.createElement('div');
    place.className = `message-rows ${name}`;
    if (isFirst) message.prepend(place);
    else message.querySelector('.message-content')?.after(place);
    return place;
}

function drawHead(row: Row, part: LastingPart, isLive: boolean): void {
    const { element } = row;
    const canOpen = rowBody(part) !== '';
    let head = element.querySelector<HTMLElement>('.work-row-head');
    if (!head || (head.tagName === 'BUTTON') !== canOpen) {
        element.replaceChildren();
        head = add(element, canOpen ? 'button' : 'div', 'work-row-head');
        add(head, 'span', 'work-row-label');
        if (canOpen) {
            (head as HTMLButtonElement).type = 'button';
            add(element, 'div', 'work-row-body');
            head.addEventListener('click', () => { row.isOpen = !row.isOpen; drawBody(row); });
        }
    }
    const label = head.querySelector('.work-row-label')!;
    const words = rowLabel(part, isLive);
    if (label.textContent !== words) label.textContent = words;
}

/** Only an open row is drawn, because a long text can come in thousands of pieces. */
function drawBody({ element, part, isOpen }: Row): void {
    const content = element.querySelector<HTMLElement>('.work-row-body');
    if (!content || !part) return;
    element.querySelector('.work-row-head')!.setAttribute('aria-expanded', String(isOpen));
    content.hidden = !isOpen;
    if (!isOpen) return;
    content.replaceChildren();
    const hint = rowHint(part);
    if (hint) add(content, 'p', 'work-row-hint', hint);
    add(content, 'div', 'work-row-text').innerHTML = renderMarkdown(rowBody(part).trim(), codeBlock);
    if (part.shortened) add(content, 'p', 'work-row-hint', 'The rest is too long to keep here.');
}

/** Draws the rows of one message, or only what changed in them. Returns true when there is a new one. */
export function drawRows(message: HTMLElement, { parts, streaming }: { parts: MessagePart[]; streaming: boolean }): boolean {
    const rows = drawn.get(message) ?? new Map<string, Row>();
    const before = rows.size;
    drawn.set(message, rows);
    for (const part of parts.filter(isLasting)) {
        const key = `${part.type}:${part.id}`;
        let row = rows.get(key);
        const place = placeFor(message, parts, part);
        if (!row) {
            row = { element: add(place, 'div', `work-row ${part.type}`), part: null, isOpen: false };
            rows.set(key, row);
        } else if (row.element.parentElement !== place) {
            place.append(row.element);
        }
        const isNew = row.part !== part;
        row.part = part;
        drawHead(row, part, streaming);
        if (isNew) drawBody(row);
    }
    return rows.size > before;
}
