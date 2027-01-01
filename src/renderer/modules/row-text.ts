/** Words for the rows in a reply (components/work-rows.ts). Pure. */
import type { LastingPart, SummaryPart } from '../../shared/types/message-parts.js';

const SUMMARY: Record<string, string> = {
    completed: 'Older messages were summarised',
    failed: 'Older messages could not be summarised',
    cancelled: 'Summarising older messages was stopped'
};

/** `isLive` is false when the reply is over, and nobody may hear the end of what still ran. */
function summaryLabel({ status }: SummaryPart, isLive: boolean): string {
    if (Object.hasOwn(SUMMARY, status)) return SUMMARY[status];
    if (status !== 'in_progress') return 'Summary of older messages';
    return isLive ? 'Summarising older messages...' : 'Summary of older messages, not finished';
}

export const rowLabel = (part: LastingPart, isLive: boolean): string => summaryLabel(part, isLive);

/** Markdown. Empty when there is nothing to open. */
export const rowBody = ({ text, error }: LastingPart): string => [error, text].filter(Boolean).join('\n\n');

export const rowHint = ({ status, text }: LastingPart): string =>
    (status === 'completed' && text ? 'The agent goes on from this summary, and no longer from every word of the messages before it. You still see them all here.' : '');
