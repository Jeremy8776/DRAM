/** Words of a written plan (components/work-rows.ts). Pure. */
import type { PlanPart } from '../../shared/types/message-parts.js';

const MAX_TITLE = 100;
const MAX_QUOTE = 300;

/** A piece that is shown, and that a note can be about. */
export interface PlanLine {
    /** Counted from 1. */
    number: number;
    /** Markdown. More than one line only for a block of code. */
    text: string;
}

/** The lines of a plan, without the empty ones. A block of code stays in one piece. */
export function planLines(text: string): PlanLine[] {
    const lines: PlanLine[] = [];
    let code: PlanLine | null = null;
    text.replace(/\r\n?/g, '\n').split('\n').forEach((line, i) => {
        const isFence = line.trimStart().startsWith('```');
        if (code) {
            code.text += `\n${isFence ? line.trimStart() : line}`;
            if (isFence) code = null;
        } else if (isFence) {
            code = { number: i + 1, text: line.trimStart() };
            lines.push(code);
        } else if (line.trim()) {
            lines.push({ number: i + 1, text: line.trimEnd() });
        }
    });
    return lines;
}

/** The first words of the plan, without their marks. */
export function planTitle({ text = '' }: PlanPart): string {
    const first = planLines(text)[0]?.text.split('\n')[0].replace(/^[\s#>*+-]+/, '').replace(/[*_`]/g, '').trim() ?? '';
    return first.length > MAX_TITLE ? `${first.slice(0, MAX_TITLE - 1).trimEnd()}…` : first;
}

/** A note on one line, as the user would write it in a message. */
export function planNote({ path }: PlanPart, { number, text }: PlanLine, note: string): string {
    const quote = text.length > MAX_QUOTE ? `${text.slice(0, MAX_QUOTE)}...` : text;
    return `In ${path ? `the plan ${path}` : 'your plan'}, line ${number}:\n${quote.split('\n').map((line) => `> ${line}`).join('\n')}\n${note.trim()}`;
}
