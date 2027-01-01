/** Words for handing work over, and for what a review brings back. Pure. */
import type { ChatEngine } from '../../shared/types/chat.js';
import type { TurnNews } from '../../shared/types/changes.js';
import type { HandoverKind } from '../../shared/types/handover.js';
import { filesText } from './changes-text.js';

export const KINDS: { kind: HandoverKind; label: string; about: string }[] = [
    { kind: 'continue', label: 'Continue', about: 'Another agent goes on with the work. It gets your requests, the latest messages, the plan and the names of the changed files.' },
    { kind: 'fresh', label: 'Fresh eyes', about: 'For when the agent is stuck. The new one gets the task and the changes, and nothing that the first one said.' },
    { kind: 'review', label: 'Review', about: 'The new agent looks for mistakes. DRAM refuses every edit that it asks for, and tells you if the folder changed all the same.' }
];

export type OfferedAgent = Pick<ChatEngine, 'id' | 'name' | 'canReview' | 'usesFolder' | 'usesDramModel' | 'readsImages'>;

/**
 * One that works in the chat's folder, and then another agent than now, because it makes other mistakes. With one agent,
 * a new chat with the same one still helps.
 */
export function suggestAgent(agents: OfferedAgent[], ownId: string | null, kind: HandoverKind): string | null {
    const able = agents.filter(({ canReview }) => kind !== 'review' || canReview);
    const best = able.some(({ usesFolder }) => usesFolder) ? able.filter(({ usesFolder }) => usesFolder) : able;
    return (best.find(({ id }) => id !== ownId) ?? best[0])?.id ?? null;
}

/** Beside the agent's name in the list. */
export function agentRemark({ id, canReview, usesFolder }: OfferedAgent, ownId: string | null, kind: HandoverKind): string {
    if (kind === 'review' && !canReview) return ' (DRAM cannot refuse its edits)';
    return [id === ownId ? ' (the same agent, in a new chat)' : '', usesFolder ? '' : ' (does not work in this folder)'].join('');
}

export interface ImageRemark {
    text: string;
    /** No image can go along. */
    isBlocked: boolean;
}

/**
 * What to say beside the images for this agent, or null. `model` is DRAM's own, for an agent that works with it. What
 * DRAM knows about a model can be wrong, so the user decides there.
 */
export function imageRemark({ name, readsImages }: OfferedAgent, model: { modelName: string; supportsImages: boolean; source: string } | null): ImageRemark | null {
    if (readsImages === false) return { text: `${name} says that it reads no images, so none go along.`, isBlocked: true };
    if (readsImages || !model || model.supportsImages) return null;
    if (model.source === 'none') return null;
    const doubt = model.source === 'default' ? `DRAM does not know if ${model.modelName} reads images` : `As far as DRAM knows, ${model.modelName} reads no images`;
    return { text: `${name} works with DRAM's model. ${doubt}. Untick them, or choose another model first.`, isBlocked: false };
}

/** What the chat says after a turn of a review, or empty. */
export function reviewRemark({ files, problem }: Pick<TurnNews, 'files' | 'problem'>, isInCopy = false): string {
    if (problem && isInCopy) return '';
    if (problem) return `DRAM cannot tell whether this review changed the folder. ${problem}`;
    if (files > 0 && isInCopy) return `${filesText(files)} changed during this review, in its separate copy of the project and not in your own folder.`;
    return files > 0
        ? `${filesText(files)} changed in the folder during this review. It was this agent, you or another app. "Changes" shows what changed, and can undo it.`
        : '';
}

/** Goes into the message box of the first chat, for the user to cut down. */
export const findingsText = (agentName: string, review: string) => `${agentName} reviewed this work and found this:\n\n${review.trim()}`;
