/** Branching from a message: which point of the chat it stands for, and the button under it. */
import { countTurns, isTurnStart } from '../../shared/chat-turns.js';
import { state } from './state.js';

const shapeOf = ({ role, meta }: any) => ({ role, byDram: meta?.byDram });

/** How many turns a branch from this message goes on from: those before something the user asked, or those up to a reply. */
export function pointOf(messages: any[], msg: any): number {
    const before = messages.slice(0, messages.indexOf(msg) + 1).map(shapeOf);
    return countTurns(before) - (isTurnStart(shapeOf(msg)) ? 1 : 0);
}

/** The message that began this turn. */
export const turnStart = (messages: any[], turn: number): any => messages.filter((msg) => isTurnStart(shapeOf(msg)))[turn];

/** A review stays a review, and a failure is not a point to go on from. */
export const canBranch = (session: any, msg: any): boolean =>
    Boolean(session) && session.from?.kind !== 'review' && (msg.role === 'user' ? isTurnStart(shapeOf(msg)) : msg.role === 'assistant' && !msg.meta?.failed);

export function makeBranchButton(msg: any, chatId: string): HTMLButtonElement | null {
    if (!canBranch(state.sessions.find(({ id }) => id === chatId), msg)) return null;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'work-button branch-button';
    button.textContent = 'Branch';
    button.title = msg.role === 'user' ? 'Ask this in another way, in a new chat that knows what was said before it' : 'Go on from here in a new chat that knows what was said up to this answer';
    button.addEventListener('click', () => {
        const session = state.sessions.find(({ id }) => id === chatId);
        if (session) void import('../components/branch-dialog.js').then(({ showBranch }) => showBranch(chatId, pointOf(session.messages, msg)));
    });
    return button;
}

/** At a branch, the user's own words stand in the chat, and what the agent was told before them can be opened. */
export function drawTold(div: HTMLElement, msg: any): void {
    if (msg.meta?.asked === undefined) return;
    const row = document.createElement('details');
    row.className = 'told-row';
    const head = document.createElement('summary');
    head.textContent = 'What the agent was told before this';
    const text = document.createElement('pre');
    text.textContent = msg.content;
    row.append(head, text);
    div.querySelector('.message-content')?.after(row);
}
