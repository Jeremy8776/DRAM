/** The place in the canvas that the user picked, and the note about it. Pure. What comes in can be from any page. */
const MAX_TEXT = 200;
const MAX_PATH = 200;

export interface Spot {
    /** Of code, counted from 1. Null for a place on a page. */
    line: number | null;
    /** Such as "button". Empty for code. */
    tag: string;
    path: string;
    text: string;
}

/** What is in the canvas now. */
export interface Shown {
    /** The file, or null for what an agent wrote in the chat. */
    file: string | null;
    isCode: boolean;
    /** There is a newer one in the canvas. */
    isOld: boolean;
}

/** One line, without marks that are not seen and could say something else than the user reads. */
function plain(value: unknown, max: number): string {
    const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').replace(/\p{C}/gu, '').trim() : '';
    return text.length > max ? `${text.slice(0, max).trimEnd()}...` : text;
}

/** Null when this is no place. */
export function readSpot(data: any, { isCode }: Pick<Shown, 'isCode'>): Spot | null {
    const text = plain(data?.text, MAX_TEXT);
    if (isCode) return Number.isSafeInteger(data?.line) && data.line > 0 ? { line: data.line, tag: '', path: '', text } : null;
    const tag = plain(data?.tag, 40);
    const path = plain(data?.path, MAX_PATH).replaceAll('`', '');
    return /^[a-z][a-z0-9-]*$/.test(tag) && path ? { line: null, tag, path, text } : null;
}

/** For the row above the note. */
export function spotLabel({ line, tag, text }: Spot): string {
    return `${line ? `Line ${line}` : `<${tag}>`}${text ? `: ${text}` : ''}`;
}

/** A note on one place, as the user would write it in a message. */
export function spotNote({ line, path, text }: Spot, { file, isCode, isOld }: Shown, note: string): string {
    const what = file ?? `the ${isCode ? 'code' : 'page'} that you made`;
    const where = `In ${isOld ? 'an earlier version of ' : ''}${what}, ${line ? `line ${line}` : `at \`${path}\``}:`;
    return [where, ...(text ? [`> ${text}`] : []), note.trim()].join('\n');
}
