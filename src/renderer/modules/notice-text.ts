/** The line for a notice of an agent's program (modules/notices.ts). Pure. */
import type { Notice } from '../../shared/types/message-parts.js';
import { escapeHtml } from './utils.js';

/** A kind that DRAM does not know gets the plain word. */
const KINDS: Record<string, string> = { info: 'Notice', warning: 'Warning', error: 'Error' };

/** A name for the style of this kind. */
export const noticeTone = ({ severity }: Notice) => (Object.hasOwn(KINDS, severity) ? severity : 'info');

export function noticeHtml(notice: Notice, count: number): string {
    const { from, title, description } = notice;
    const kind = Object.hasOwn(KINDS, notice.severity) ? KINDS[notice.severity] : 'Notice';
    return `<span class="notice-kind">${kind} from ${escapeHtml(from)}</span> ${escapeHtml(title)}${count > 1 ? ` <span class="notice-count">(${count} times)</span>` : ''}`
        + (description ? `<div class="notice-more">${escapeHtml(description)}</div>` : '');
}
