/** Words for the rows in a reply (components/work-rows.ts). Pure. */
import type { LastingPart, PlanPart, SummaryPart } from '../../shared/types/message-parts.js';
import { planTitle } from './plan-text.js';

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

const planLabel = (plan: PlanPart) => [`Plan${plan.isWithdrawn ? ' (taken back)' : ''}`, planTitle(plan)].filter(Boolean).join(': ');

export const rowLabel = (part: LastingPart, isLive: boolean): string => (part.type === 'plan' ? planLabel(part) : summaryLabel(part, isLive));

/** Markdown. Empty when there is nothing to open. */
export const rowBody = (part: LastingPart): string => (part.type === 'plan' ? part.text ?? '' : [part.error, part.text].filter(Boolean).join('\n\n'));

function planHint({ path, isWithdrawn }: PlanPart): string {
    const where = path ? ` It is also in the file ${path}.` : '';
    return isWithdrawn ? `The agent took this plan back.${where}` : `Press a line number to write a note for the agent.${where}`;
}

export function rowHint(part: LastingPart): string {
    if (part.type === 'plan') return planHint(part);
    return part.status === 'completed' && part.text
        ? 'The agent goes on from this summary, and no longer from every word of the messages before it. You still see them all here.' : '';
}
