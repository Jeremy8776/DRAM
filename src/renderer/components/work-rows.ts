/**
 * Rows in a reply for what the agent did beside its words, and that the user can open: a summary of older messages, a
 * written plan, and the work of each subagent (agent-row.ts).
 * Everything else that it did is in the activity drawer (modules/work-drawer.ts).
 *
 * Invariants:
 * - A row that the user opened stays open while its content grows, and a note that the user writes in it stays too.
 * - Text from an agent is written as plain text, or goes through `renderMarkdown`, which makes it safe.
 * - A row is a button only when there is something to open.
 */
import { isRow } from '../../shared/message-parts.js';
import type { MessagePart, PlanPart, RowPart } from '../../shared/types/message-parts.js';
import { renderMarkdown } from '../modules/markdown.js';
import { planLines, planNote } from '../modules/plan-text.js';
import { hasBody, inTree, rowBody, rowHint, rowLabel } from '../modules/row-text.js';
import { codeBlock, drawAgent, drawStop } from './agent-row.js';
import { add } from './dialog-utils.js';
import { addNumber, hasOpenNote, moveAlong, openNote } from './note-form.js';

interface Row {
    element: HTMLElement;
    part: RowPart | null;
    isOpen: boolean;
}

/** By the element of the message, and then by the part. */
const drawn = new WeakMap<HTMLElement, Map<string, Row>>();

/** A deeper subagent stays readable in a narrow window. */
const MAX_DEPTH = 4;
const INDENT = 16;

/** What came before the first word is shown above the words, once there are any. */
function placeFor(message: HTMLElement, parts: MessagePart[], part: RowPart): HTMLElement {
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

function drawHead(row: Row, part: RowPart, isLive: boolean): void {
    const { element } = row;
    const canOpen = hasBody(part);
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

/** Each line with its number, which opens a note. A plan that the agent took back has no numbers. */
function addPlan(content: HTMLElement, plan: PlanPart, onNoteClosed: () => void): void {
    const list = add(content, 'div', 'work-row-text plan-lines');
    list.addEventListener('keydown', (event) => moveAlong(list, event));
    planLines(plan.text ?? '').forEach((line, i) => {
        const row = add(list, 'div', 'plan-line');
        if (!plan.isWithdrawn) {
            addNumber(row, line.number, `Line ${line.number}, write a note`, i === 0, (button) => openNote(row, button, {
                label: `Note on line ${line.number}`, write: (note) => planNote(plan, line, note), onClose: onNoteClosed
            }));
        }
        add(row, 'div', 'plan-text').innerHTML = renderMarkdown(line.text, codeBlock);
    });
}

/** Only an open row is drawn, because a long text can come in thousands of pieces. */
function drawBody(row: Row): void {
    const { element, part, isOpen } = row;
    const content = element.querySelector<HTMLElement>('.work-row-body');
    if (!content || !part) return;
    element.querySelector('.work-row-head')!.setAttribute('aria-expanded', String(isOpen));
    content.hidden = !isOpen;
    if (!isOpen || hasOpenNote(content)) return;
    if (part.type === 'agent') return drawAgent(content, part);
    content.replaceChildren();
    const hint = rowHint(part);
    if (hint) add(content, 'p', 'work-row-hint', hint);
    // A newer version can have come while the user wrote.
    if (part.type === 'plan') addPlan(content, part, () => { if (row.part !== part) drawBody(row); });
    else add(content, 'div', 'work-row-text').innerHTML = renderMarkdown(rowBody(part).trim(), codeBlock);
    if (part.shortened) add(content, 'p', 'work-row-hint', 'The rest is too long to keep here.');
}

/** Draws the rows of one message, or only what changed in them. Returns true when there is a new one. */
export function drawRows(message: HTMLElement, { parts, streaming }: { parts: MessagePart[]; streaming: boolean }): boolean {
    const rows = drawn.get(message) ?? new Map<string, Row>();
    const before = rows.size;
    drawn.set(message, rows);
    const shown = parts.filter(isRow);
    // A written plan can turn into a list of steps, which has no row.
    for (const [key, { element }] of rows) {
        if (shown.some((part) => key === `${part.type}:${part.id}`)) continue;
        element.remove();
        rows.delete(key);
    }
    let last: HTMLElement | null = null;
    for (const { part, depth, top } of inTree(shown)) {
        const key = `${part.type}:${part.id}`;
        const place = placeFor(message, parts, top);
        let row = rows.get(key);
        const isPlaced = row?.element.parentElement === place;
        if (!row) {
            row = { element: document.createElement('div'), part: null, isOpen: false };
            row.element.className = `work-row ${part.type}`;
            if (depth > 0) row.element.style.marginLeft = `${Math.min(depth, MAX_DEPTH) * INDENT}px`;
            rows.set(key, row);
        }
        // A row that is in its place is never moved, because it would lose the focus.
        if (!isPlaced && last?.parentElement === place) last.after(row.element);
        else if (!isPlaced) place.prepend(row.element);
        last = row.element;
        const isNew = row.part !== part;
        row.part = part;
        drawHead(row, part, streaming);
        if (part.type === 'agent') drawStop(row.element, part);
        if (isNew) drawBody(row);
    }
    return rows.size > before;
}
