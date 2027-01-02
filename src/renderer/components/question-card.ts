/**
 * The question of a chat on screen, above the message box, or under its own list while two chats are compared. Other
 * chats and the rest of DRAM stay usable.
 *
 * Invariants:
 * - The card takes no focus, because the user may be typing. So a stray Enter or Escape answers nothing.
 * - An answer counts only when the card was on screen for a moment. A double click on one question must not
 *   answer the next one, and a click that was meant for something else must not answer at all.
 */
import { onActivity } from '../modules/chat-activity.js';
import { answerQuestion, questionOf } from '../modules/questions.js';
import type { ChatQuestion } from '../modules/questions.js';
import { placesFor } from '../modules/panes.js';
import { state } from '../modules/state.js';
import { addButtons, addWords } from './dialog-choice.js';
import { add } from './dialog-utils.js';

const SETTLE_MS = 500;

/** Kept while the question is open, so that a half-typed secret is still there after a look at another chat. */
const cards = new Map<string, HTMLElement>();
/** When each card came on screen last. */
const shownAt = new WeakMap<HTMLElement, number>();

function fillSecret(card: HTMLElement, { title, confirmText }: ChatQuestion, answer: (value: string | null) => void): void {
    const form = add(card, 'form', 'question-card-secret') as HTMLFormElement;
    const input = add(form, 'input', 'mono-input') as HTMLInputElement;
    input.type = 'password';
    input.autocomplete = 'off';
    input.setAttribute('aria-label', title);
    const cancel = add(form, 'button', 'dialog-choice-button no', 'Not now') as HTMLButtonElement;
    cancel.type = 'button';
    cancel.addEventListener('click', () => answer(null));
    const save = add(form, 'button', 'dialog-choice-button yes', confirmText || 'Save') as HTMLButtonElement;
    save.type = 'submit';
    form.addEventListener('submit', (event) => {
        event.preventDefault();
        if (input.value.trim()) answer(input.value);
        else input.focus();
    });
}

/** The card counts as new on its place from now on. */
export const markShown = (card: HTMLElement): void => { shownAt.set(card, performance.now()); };

export function makeCard(question: ChatQuestion): HTMLElement {
    const card = document.createElement('section');
    card.className = 'question-card';
    card.setAttribute('aria-label', question.title);
    addWords(add(card, 'div', 'question-card-words'), question);
    const answer = (value: string | null) => {
        if (performance.now() - (shownAt.get(card) ?? Infinity) >= SETTLE_MS) answerQuestion(question.requestId, value);
    };
    if (question.kind === 'secret') {
        fillSecret(card, question, answer);
    } else {
        const choices = question.choices || [];
        // An agent can offer only ways to say yes.
        const canRefuse = choices.some(({ tone }) => tone === 'no');
        addButtons(card, canRefuse ? choices : [...choices, { id: null, label: 'No answer', tone: 'no', lasting: false }], answer);
    }
    return card;
}

function render(): void {
    for (const id of cards.keys()) if (!state.sessions.some((session) => questionOf(session.id)?.requestId === id)) cards.delete(id);
    for (const [place, chatId] of placesFor('question-card')) {
        const question = chatId === null ? undefined : questionOf(chatId);
        if (!question) {
            place.replaceChildren();
            continue;
        }
        let card = cards.get(question.requestId);
        if (!card) cards.set(question.requestId, card = makeCard(question));
        if (place.firstElementChild === card) continue;
        markShown(card);
        place.replaceChildren(card);
    }
}

export function initQuestionCard(): void {
    onActivity(render);
    window.addEventListener('dram:session:changed', render);
    render();
}
