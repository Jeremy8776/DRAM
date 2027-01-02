/**
 * A skill that an agent proposes, below its reply. The user opens it, reads all of it, and can save it there.
 *
 * Invariants:
 * - The button that saves is below the whole text, and is there only once that text is on screen. Every agent follows
 *   a saved skill, so nobody should save one unread.
 * - The text is shown as plain text, with nothing left out, exactly as it is saved.
 */
import { splitProposals } from '../../shared/reply-proposals.js';
import type { SkillProposal } from '../../shared/reply-proposals.js';
import type { ProposalState } from '../../shared/types/brain.js';
import { plainError } from '../modules/agent-text.js';
import { showToast } from './dialog-toast.js';
import { add } from './dialog-utils.js';

const KNOWN: Record<Exclude<ProposalState, 'new'>, string> = {
    saved: 'In your skills',
    taken: 'You have another skill with this name'
};

function addButton(place: HTMLElement, name: string, label: string, onPress: (button: HTMLButtonElement) => unknown): HTMLButtonElement {
    const button = add(place, 'button', 'dialog-choice-button no', name) as HTMLButtonElement;
    button.type = 'button';
    button.setAttribute('aria-label', label);
    button.addEventListener('click', () => onPress(button));
    return button;
}

function drawBody(row: HTMLElement, { name, text }: SkillProposal, settled: Promise<ProposalState>): HTMLElement {
    const body = add(row, 'div', 'work-row-body skill-row-body');
    const code = add(body, 'pre', 'row-code skill-row-text', text);
    code.tabIndex = 0;
    code.setAttribute('aria-label', `The whole skill ${name}`);
    const end = add(body, 'div', 'skill-row-end');
    add(end, 'span', 'skill-row-hint', 'Every agent can follow it in new chats. Save it only when you agree with all of it.');
    const settle = (state: Exclude<ProposalState, 'new'>) => {
        end.replaceChildren();
        add(end, 'span', 'memory-row-state', KNOWN[state]);
    };
    void settled.then((state) => {
        if (state !== 'new') return settle(state);
        addButton(end, 'Save this skill', `Save the skill ${name}`, async (button) => {
            button.disabled = true;
            try {
                await window.dram.brain.addSkill(text);
                settle('saved');
                end.setAttribute('role', 'status');
            } catch (err) {
                button.disabled = false;
                showToast({ message: plainError(err), type: 'error', duration: 10_000 });
            }
        });
    });
    return body;
}

function addRow(place: HTMLElement, proposal: SkillProposal, settled: Promise<ProposalState>): void {
    const row = add(place, 'div', 'work-row skill-row');
    const head = add(row, 'div', 'memory-row');
    const words = add(head, 'div', 'memory-row-words');
    add(words, 'span', 'memory-row-label', 'A skill for your agents');
    add(words, 'span', 'memory-row-line', proposal.name);
    add(words, 'span', 'memory-row-label', proposal.description);
    let body: HTMLElement | null = null;
    const button = addButton(head, 'Read it', `Read the skill ${proposal.name}`, () => {
        if (body) body.hidden = !body.hidden;
        else body = drawBody(row, proposal, settled);
        button.textContent = body.hidden ? 'Read it' : 'Close';
        button.setAttribute('aria-expanded', String(!body.hidden));
    });
    button.setAttribute('aria-expanded', 'false');
}

/** Only for a reply that is over, because before that the block has no end. */
export function drawSkillRows(message: HTMLElement, { role, content, streaming, meta }: { role: string; content?: string; streaming?: boolean; meta?: { failed?: boolean } }): void {
    if (role !== 'assistant' || streaming || meta?.failed || message.querySelector('.skill-rows')) return;
    const { skills } = splitProposals(content || '');
    if (!skills.length) return;
    const place = document.createElement('div');
    place.className = 'message-rows skill-rows';
    message.querySelector('.message-meta')?.before(place);
    // When DRAM cannot say, the press that saves still looks again.
    const states = window.dram.brain.compareSkills(skills.map(({ text }) => text)).catch((): ProposalState[] => []);
    skills.forEach((skill, i) => addRow(place, skill, states.then((all) => all[i] ?? 'new')));
}
