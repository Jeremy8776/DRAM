/** Words about comparing two agents. Pure. */
import type { WorktreeWork } from '../../shared/types/worktrees.js';
import { filesText } from './changes-text.js';
import type { ChatStatus } from './chat-status.js';
import { NO_SANDBOX } from './worktree-text.js';

export const COMPARE_NOTES = [
    'Two agents use about twice as many tokens as one. DRAM does not judge the results. You look at both, and keep the one you want.',
    'Files that git ignores, such as installed packages, are not in the copies, unless the project names them in a .worktreeinclude file.',
    NO_SANDBOX
];

export const compareIntro = (folder: string) => `Two new chats open beside each other, each with its own agent. Each agent works in its own separate copy of ${folder}. Both copies have the same content, also what is not committed yet. Then you write one message, and both agents get it.`;

export function durationText(ms: number): string {
    const seconds = Math.max(1, Math.round(ms / 1000));
    const [hours, minutes] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60];
    if (hours > 0) return `${hours} h ${minutes} min`;
    return minutes > 0 ? `${minutes} min ${seconds % 60} s` : `${seconds} s`;
}

export function sideStatus(status: ChatStatus, hasAnswer: boolean): string {
    if (status === 'blocked') return 'Waits for your answer';
    if (status === 'working') return 'Working';
    if (status === 'failed') return 'Failed';
    return hasAnswer ? 'Finished' : 'Ready';
}

export interface SideFacts {
    /** Null when DRAM did not see it, such as before a restart. */
    workedMs: number | null;
    /** Null when the agent did not say. */
    tokens: number | null;
    /** Null while DRAM looks, or when it cannot tell. */
    work: Pick<WorktreeWork, 'files' | 'commits' | 'outOfReach'> | null;
    /** A turn changed something, whether the project has it by now or not. */
    hasChanged: boolean;
}

/** What came out of one side, in one line. */
export function factsText({ workedMs, tokens, work, hasChanged }: SideFacts): string {
    const facts: string[] = [];
    if (work) {
        const files = work.files.filter(({ state }) => state !== 'as-left');
        const sum = (key: 'added' | 'removed') => files.reduce((total, file) => total + (file[key] ?? 0), 0);
        if (files.length > 0) facts.push(`${filesText(files.length)} changed, +${sum('added')} -${sum('removed')}`);
        else facts.push(hasChanged ? 'the project has every change' : 'no file changed');
        if (work.outOfReach.length > 0) facts.push(`${filesText(work.outOfReach.length)} that DRAM cannot compare`);
        if (work.commits > 0) facts.push(`${work.commits} ${work.commits === 1 ? 'commit' : 'commits'}`);
    }
    if (workedMs !== null) facts.push(durationText(workedMs));
    if (tokens !== null) facts.push(`${tokens.toLocaleString('en-GB')} tokens`);
    return facts.join(' · ');
}

/** Asks about the side that was not kept. `isBrought` is false when there was nothing to put in the project. */
export function otherSideQuestion(kept: string, other: string, isBrought: boolean): { ask: string; lead: string; no: string } {
    return {
        ask: 'Delete the other side?',
        lead: `${isBrought ? `The work of ${kept} is in the project now, and it is not committed.` : `${kept} has no file that the project lacks, so nothing was written.`} The chat with ${other} will be gone for good if you delete it.`,
        no: 'Keep both'
    };
}
