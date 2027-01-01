/**
 * Turns a chat message into HTML.
 *
 * Invariant: a message can hold text copied from anywhere, so nothing in it becomes markup or an
 * attribute by itself. Every piece is escaped, and an SVG is shown as an image, which runs no scripts.
 */
import { escapeHtml } from './utils.js';

/** Marks where a finished piece goes back in. Removed from the message first, so it cannot be forged. */
const OPEN = '\u0001';
const CLOSE = '\u0002';
const MARKS = new RegExp(`[${OPEN}${CLOSE}]`, 'g');
const KEPT = new RegExp(`${OPEN}(\\d+)${CLOSE}`, 'g');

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

/** `renderCodeBlock` must return safe HTML. */
export function renderMarkdown(text: string, renderCodeBlock: (language: string, code: string) => string): string {
    if (!text) return '';

    const kept: string[] = [];
    const keep = (html: string) => `${OPEN}${kept.push(html) - 1}${CLOSE}`;
    // A kept piece can only hold earlier ones, so this always ends.
    const restore = (html: string): string => html.replace(KEPT, (_, index) => restore(kept[Number(index)] ?? ''));

    // Code first, so that SVG or links inside it are shown as they were written.
    let html = String(text).replace(MARKS, '')
        .replace(/```([a-zA-Z0-9_+.-]*)[^\n]*\n([\s\S]*?)```/g, (_, language, code) => keep(renderCodeBlock(language, code)))
        .replace(/`([^`\n]+)`/g, (_, code) => keep(`<code>${escapeHtml(code)}</code>`))
        .replace(/<svg[\s>][\s\S]*?<\/svg>/gi, (svg) => keep(renderSvg(restoreNothing(svg))))
        .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, address) => keep(renderLink(label, restoreNothing(address))));

    html = escapeHtml(html);

    // Bold and italic
    html = html.replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>');
    html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/\*(.+?)\*/g, '<em>$1</em>');
    html = html.replace(/___(.+?)___/g, '<strong><em>$1</em></strong>');
    html = html.replace(/__(.+?)__/g, '<strong>$1</strong>');
    html = html.replace(/_(.+?)_/g, '<em>$1</em>');

    // Headers (only at start of line)
    html = html.replace(/^(#{1,6})\s+(.+)$/gm, (_, marks, title) => `<h${marks.length}>${title}</h${marks.length}>`);

    // Line breaks (preserve newlines)
    return restore(html.replace(/\n/g, '<br>'));
}

/** A kept piece is HTML, which has no place inside an address or an image. */
function restoreNothing(text: string): string {
    return text.replace(KEPT, '');
}
