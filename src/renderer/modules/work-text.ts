/** Words the record of a reply for the activity drawer, and for the button that opens it. Pure. */
import { changedLines, isRow } from '../../shared/message-parts.js';
import { mailLabel, rowLabel } from './row-text.js';
import type { DiffPart, MessagePart, ToolPart } from '../../shared/types/message-parts.js';

const MAX_LINES = 12;
const MAX_CHANGED_LINES = 40;
const MAX_TARGETS = 5;
const PLAN_MARKS: Record<string, string> = { completed: '[x]', in_progress: '[>]' };

function firstLines(lines: string[], limit: number): string[] {
    const hidden = lines.length - limit;
    return hidden > 1 ? [...lines.slice(0, limit), `... ${hidden} more lines`] : lines;
}

function describeTool(tool: ToolPart, isOver: boolean): string {
    // Nobody will hear the end of a call that still ran when its turn ended.
    const status = isOver && (tool.status === 'pending' || tool.status === 'running') ? 'not finished' : tool.status;
    const targets = (tool.locations || []).map(({ path, line }) => `  > target: ${path}${line ? `:${line}` : ''}`);
    return [
        `[ACTION] ${tool.name.toUpperCase()} (${status})`,
        ...(tool.title && tool.title !== tool.name && tool.title !== tool.command ? [`  ${tool.title}`] : []),
        ...firstLines(targets, MAX_TARGETS),
        ...(tool.url ? [`  > url: ${tool.url}`] : []),
        ...(tool.query ? [`  > query: ${tool.query}`] : []),
        ...(tool.command ? [`  $ ${tool.command}`] : []),
        ...(tool.output ? firstLines(tool.output.trimEnd().split('\n'), MAX_LINES).map((line) => `  | ${line}`) : []),
        ...(tool.shortened ? ['  (shortened)'] : [])
    ].join('\n');
}

function describeDiff({ path, oldText, newText, shortened }: DiffPart): string {
    const { before, after } = changedLines(oldText ?? '', newText);
    const lines = [...before.map((line) => `  - ${line}`), ...after.map((line) => `  + ${line}`)];
    return [`[${oldText === null ? 'NEW FILE' : 'CHANGE'}] ${path}`, ...firstLines(lines, MAX_CHANGED_LINES), ...(shortened ? ['  (shortened)'] : [])].join('\n');
}

export function describe(part: MessagePart, isOver: boolean): string {
    switch (part.type) {
        case 'thought': return `${part.shortened ? '(earlier thoughts left out)\n' : ''}${part.text.trim()}`;
        case 'tool': return describeTool(part, isOver);
        case 'diff': return describeDiff(part);
        // The row of a written plan in the chat has the rest, and so has the one of a summary.
        case 'plan': return isRow(part) ? `[WRITTEN PLAN] ${rowLabel(part, !isOver)}` : ['[PLAN]', ...part.entries.map(({ content, status }) => `  ${PLAN_MARKS[status] || '[ ]'} ${content}`)].join('\n');
        case 'agent': return `[SUBAGENT] ${rowLabel(part, !isOver)}`;
        case 'mail': return [`[MESSAGE] ${mailLabel(part)}`, ...firstLines(part.text.trim().split('\n'), MAX_LINES).map((line) => `  | ${line}`)].join('\n');
        case 'summary': return `[SUMMARY] ${rowLabel(part, !isOver)}`;
        // The chat itself shows the text.
        default: return '';
    }
}

/** A part that did not change is the same object, and a long reply is drawn again with every word. */
const known = { running: new WeakMap<MessagePart, string>(), over: new WeakMap<MessagePart, string>() };

export function workText(parts: MessagePart[], isOver: boolean): string {
    const cache = isOver ? known.over : known.running;
    return parts.map((part) => {
        if (!cache.has(part)) cache.set(part, describe(part, isOver));
        return cache.get(part);
    }).filter(Boolean).join('\n\n');
}

const count = (amount: number, one: string, many: string) => `${amount} ${amount === 1 ? one : many}`;

/** What the work comes down to, or an empty text when there was none. */
export function workLabel(parts: MessagePart[] = []): string {
    const has = (type: MessagePart['type']) => parts.some((part) => part.type === type);
    const steps = parts.filter(({ type }) => type === 'tool').length;
    const files = new Set(parts.map((part) => (part.type === 'diff' ? part.path : null)).filter(Boolean)).size;
    if (steps) return [count(steps, 'step', 'steps'), files ? `${count(files, 'file', 'files')} edited` : ''].filter(Boolean).join(', ');
    return parts.some((part) => part.type === 'plan' && !isRow(part)) ? 'plan' : has('thought') ? 'thoughts' : '';
}
