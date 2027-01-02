/** Words for the rows in a reply (components/work-rows.ts). Pure. */
import type { AgentPart, MailPart, PlanPart, RowPart, SummaryPart } from '../../shared/types/message-parts.js';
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

const AGENT: Record<string, string> = { running: 'working', requires_action: 'waits for an answer', unknown: 'not known if it still works' };
const ENDS: Record<string, string> = {
    end_turn: 'finished', cancelled: 'stopped', error: 'failed', refusal: 'refused to go on',
    max_tokens: 'stopped at its token limit', max_turn_requests: 'stopped at its step limit'
};
const wordIn = (words: Record<string, string>, key = '') => (Object.hasOwn(words, key) ? words[key] : '');

/** How a subagent stands, as far as its agent said. Empty when it said nothing that DRAM knows. */
export const agentState = ({ state, stopReason }: AgentPart): string => (state === 'idle' ? wordIn(ENDS, stopReason) || 'not working' : wordIn(AGENT, state));

const agentLabel = (agent: AgentPart) => [`Subagent${agent.title ? `: ${agent.title}` : ''}`, agentState(agent)].filter(Boolean).join(', ');

const planLabel = (plan: PlanPart) => [`Plan${plan.isWithdrawn ? ' (taken back)' : ''}`, planTitle(plan)].filter(Boolean).join(': ');

export function rowLabel(part: RowPart, isLive: boolean): string {
    if (part.type === 'agent') return agentLabel(part);
    return part.type === 'plan' ? planLabel(part) : summaryLabel(part, isLive);
}

/** Markdown. */
export function rowBody(part: RowPart): string {
    if (part.type === 'agent') return '';
    return part.type === 'plan' ? part.text ?? '' : [part.error, part.text].filter(Boolean).join('\n\n');
}

/** False when there is nothing to open. */
export const hasBody = (part: RowPart): boolean => (part.type === 'agent' ? part.parts.length > 0 || rowHint(part) !== '' : rowBody(part) !== '');

function planHint({ path, isWithdrawn }: PlanPart): string {
    const where = path ? ` It is also in the file ${path}.` : '';
    return isWithdrawn ? `The agent took this plan back.${where}` : `Press a line number to write a note for the agent.${where}`;
}

const agentHint = ({ description, folder, error }: AgentPart) =>
    [description, folder && `It works in ${folder}.`, error && `It failed: ${error}`].filter(Boolean).join('\n');

/** Each subagent is followed by the ones it started. `top` is the row that this one is under, or itself. */
export function inTree(rows: RowPart[]): { part: RowPart; depth: number; top: RowPart }[] {
    const agents = new Set(rows.filter(({ type }) => type === 'agent').map(({ id }) => id));
    const parentOf = (part: RowPart) => (part.type === 'agent' && part.parent && part.parent !== part.id && agents.has(part.parent) ? part.parent : null);
    const seen = new Set<RowPart>();
    const withChildren = (part: RowPart, depth: number, top: RowPart): { part: RowPart; depth: number; top: RowPart }[] => {
        if (seen.has(part)) return [];
        seen.add(part);
        const own = part.type === 'agent' ? rows.filter((each) => parentOf(each) === part.id) : [];
        return [{ part, depth, top }, ...own.flatMap((each) => withChildren(each, depth + 1, top))];
    };
    return rows.filter((part) => !parentOf(part)).flatMap((part) => withChildren(part, 0, part));
}

/** What one agent said to another, above the words. */
export const mailLabel = ({ way, who }: MailPart): string => `${way === 'to' ? 'To' : 'From'} ${who || 'another session'}`;

export function rowHint(part: RowPart): string {
    if (part.type === 'agent') return agentHint(part);
    if (part.type === 'plan') return planHint(part);
    return part.status === 'completed' && part.text
        ? 'The agent goes on from this summary, and no longer from every word of the messages before it. You still see them all here.' : '';
}
