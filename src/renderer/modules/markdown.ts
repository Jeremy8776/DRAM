/**
 * Turns a chat message into HTML.
 *
 * Invariant: a message can hold text copied from anywhere, so nothing in it becomes markup or an
 * attribute by itself. Every piece is escaped, and an SVG is shown as an image, which runs no scripts.
 */
import { renderLines } from './markdown-lines.js';
import { escapeHtml } from './utils.js';

/** Marks where a finished piece goes back in. Removed from the message first, so it cannot be forged. */
const OPEN = '\u0001';
const CLOSE = '\u0002';
const MARKS = new RegExp(`[${OPEN}${CLOSE}]`, 'g');
const KEPT = new RegExp(`${OPEN}(\\d+)${CLOSE}`, 'g');
const ONLY_KEPT = new RegExp(`^\\s*${OPEN}(\\d+)${CLOSE}\\s*$`);

const SAFE_PROTOCOLS = ['http:', 'https:', 'mailto:', 'tel:'];

function isSafeAddress(href: string): boolean {
    const address = href.toLowerCase();
    return SAFE_PROTOCOLS.some((protocol) => address.startsWith(protocol)) || (!address.includes(':') && !address.startsWith('//'));
}

function renderLink(text: string, address: string): string {
    const href = address.trim();
    if (!isSafeAddress(href)) return `<u>${escapeHtml(text)}</u>`;
    // The title shows where the link really goes, whatever its text says.
    return `<a href="${escapeHtml(href)}" title="${escapeHtml(href)}" target="_blank" rel="noopener">${escapeHtml(text)}</a>`;
}

function renderSvg(svg: string): string {
    // An image needs the namespace, which inline SVG may leave out.
    const source = /^<svg[^>]*\sxmlns\s*=/i.test(svg) ? svg : svg.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
    return `<div class="chat-svg-container"><img alt="Drawing" src="data:image/svg+xml,${encodeURIComponent(source.replace(/\p{Surrogate}/gu, '\uFFFD'))}"></div>`;
}

/** Bold and italic, inside one line. */
function renderInline(html: string): string {
    return html.replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>')
        .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
        .replace(/\*(.+?)\*/g, '<em>$1</em>')
        .replace(/___(.+?)___/g, '<strong><em>$1</em></strong>')
        .replace(/__(.+?)__/g, '<strong>$1</strong>')
        .replace(/_(.+?)_/g, '<em>$1</em>');
}

/** As many backticks close a block as opened it, so that a block can hold another one. */
const BLOCK = /(?<!`)(`{3,})(?!`)([a-zA-Z0-9_+.-]*)[^\n]*\n([\s\S]*?)\1`*/g;
/** The reply is not at its end yet, or its writer forgot to close it. */
const OPEN_BLOCK = /(^|\n)[ \t]*`{3,}([a-zA-Z0-9_+.-]*)[^`\n]*\n([\s\S]*)$/;

/** `renderCodeBlock` must return safe HTML. */
export function renderMarkdown(text: string, renderCodeBlock: (language: string, code: string, isOpen?: boolean) => string): string {
    if (!text) return '';

    const kept: string[] = [];
    const keep = (html: string) => `${OPEN}${kept.push(html) - 1}${CLOSE}`;
    /** Kept pieces that are as wide as the message, such as code. */
    const wide = new Set<string>();
    const keepWide = (html: string) => {
        wide.add(String(kept.length));
        return keep(html);
    };
    // A kept piece can only hold earlier ones, so this always ends.
    const restore = (html: string): string => html.replace(KEPT, (_, index) => restore(kept[Number(index)] ?? ''));

    // Code first, so that SVG or links inside it are shown as they were written.
    let html = String(text).replace(MARKS, '')
        .replace(BLOCK, (_, _marks, language, code) => keepWide(renderCodeBlock(language, code)))
        .replace(OPEN_BLOCK, (_, before, language, code) => before + keepWide(renderCodeBlock(language, code, true)))
        .replace(/`([^`\n]+)`/g, (_, code) => keep(`<code>${escapeHtml(code)}</code>`))
        .replace(/<svg[\s>][\s\S]*?<\/svg>/gi, (svg) => keepWide(renderSvg(restoreNothing(svg))))
        .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, address) => keep(renderLink(label, restoreNothing(address))));

    const isWide = (line: string) => wide.has(ONLY_KEPT.exec(line)?.[1] ?? '');
    return restore(renderLines(escapeHtml(html), renderInline, isWide));
}

/** A kept piece is HTML, which has no place inside an address or an image. */
function restoreNothing(text: string): string {
    return text.replace(KEPT, '');
}
