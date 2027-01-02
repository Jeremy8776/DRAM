/**
 * One task on the board of a team: what its agent does, and when it needs the user, a way to answer on the spot.
 *
 * Invariants:
 * - Everything is written as plain text, because it comes from agents.
 * - A question looks and works as it does in its chat (question-card.ts). It keeps its card while the board is drawn again.
 * - Words that the user typed for an agent stay until they are sent.
 */
import type { Team, TeamTask } from '../../shared/types/teams.js';
import { plainError } from '../modules/agent-text.js';
import { getEngines } from '../modules/chat-engines.js';
import { reopen } from '../modules/chats.js';
import { questionOf } from '../modules/questions.js';
import type { ChatQuestion } from '../modules/questions.js';
import { sendText } from '../modules/send-text.js';
import { state } from '../modules/state.js';
import { asSentence, columnOf, nowDoing, resultLine, timeText } from '../modules/team-text.js';
import { isWaiting } from '../modules/turns.js';
import { showChoiceDialog } from './dialog-choice.js';
import { showToast } from './dialog-toast.js';
import { add } from './dialog-utils.js';
import { makeCard, markShown } from './question-card.js';

const MAX_REPLY = 20_000;

export const session = (id: string | null) => state.sessions.find((each) => each.id === id);
const nameOf = (engineId: string) => getEngines().find(({ id }) => id === engineId)?.name ?? 'An agent that is gone';

/** What the agent of this task asks now. */
export const questionIn = ({ chatId, state: at }: TeamTask): ChatQuestion | undefined => (chatId !== null && at === 'working' ? questionOf(chatId) : undefined);
export const asks = (task: TeamTask): boolean => questionIn(task) !== undefined;

const questions = new Map<string, HTMLElement>();
let lastOrder = '';
/** What the user typed for an agent, by team and task. */
const replies = new Map<string, string>();

/** After each drawing. A question that moved could be under a pointer that was meant for something else. */
export function settleQuestions(team: Team): void {
    const open = team.tasks.map((task) => questionIn(task)?.requestId ?? '');
    for (const id of questions.keys()) if (!open.includes(id)) questions.delete(id);
    const order = team.tasks.map((task, at) => `${columnOf(task, asks(task))} ${open[at]}`).join('\n');
    if (order !== lastOrder) for (const card of questions.values()) markShown(card);
    lastOrder = order;
}

// ---- What the buttons do ---------------------------------------------------

export const act = (work: () => unknown) => () => {
    Promise.resolve().then(work).catch((err) => showToast({ message: plainError(err), type: 'error' }));
};

async function tryAgain(team: Team, task: TeamTask): Promise<void> {
    const engineId = team.workers.length === 1 ? team.workers[0] : await showChoiceDialog({
        title: `Who tries "${task.title}" again?`,
        message: 'The agent gets a new copy with the newest work of the team. The chat of the last try stays.',
        choices: team.workers.map((id) => ({ id, label: nameOf(id), tone: id === task.engineId ? 'yes' as const : 'no' as const, lasting: false }))
    });
    if (engineId) await window.dram.teams.tryAgain(team.id, task.id, engineId);
}

/** Goes to the agent as a message in its own chat. */
async function reply(key: string, chatId: string): Promise<void> {
    const text = replies.get(key)?.trim();
    if (!text) return;
    if (!await reopen(chatId)) throw new Error('This chat was deleted.');
    if (isWaiting(chatId)) throw new Error('The agent is at work. Wait for its answer first.');
    replies.delete(key);
    sendText(chatId, text, undefined);
}

// ---- Drawing ---------------------------------------------------------------

export function addButton(parent: HTMLElement, text: string, key: string, onPress: () => unknown, isMain = false): HTMLButtonElement {
    const button = add(parent, 'button', `dialog-choice-button${isMain ? ' yes' : ''}`, text) as HTMLButtonElement;
    button.type = 'button';
    button.dataset.key = key;
    button.addEventListener('click', act(onPress));
    return button;
}

function addQuestion(card: HTMLElement, question: ChatQuestion): void {
    let box = questions.get(question.requestId);
    if (!box) {
        box = makeCard(question);
        box.classList.add('team-question');
        for (const [at, field] of box.querySelectorAll<HTMLElement>('button, input').entries()) field.dataset.key = `question ${question.requestId} ${at}`;
        questions.set(question.requestId, box);
        // The new card is no reason to make the others wait.
        markShown(box);
    }
    card.append(box);
}

function addReply(card: HTMLElement, team: Team, task: TeamTask): void {
    const key = `${team.id} ${task.id}`;
    const form = add(card, 'form', 'team-reply') as HTMLFormElement;
    const field = add(form, 'textarea', 'mono-input') as HTMLTextAreaElement;
    Object.assign(field, { rows: 1, maxLength: MAX_REPLY, placeholder: 'Answer the agent', value: replies.get(key) ?? '' });
    field.dataset.key = `reply ${task.id}`;
    field.setAttribute('aria-label', `Answer the agent of: ${task.title}`);
    const send = add(form, 'button', 'dialog-choice-button yes', 'Send') as HTMLButtonElement;
    Object.assign(send, { type: 'submit', disabled: !field.value.trim() });
    field.addEventListener('input', () => {
        replies.set(key, field.value);
        send.disabled = !field.value.trim();
    });
    field.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
        event.preventDefault();
        form.requestSubmit();
    });
    form.addEventListener('submit', (event) => {
        event.preventDefault();
        act(() => reply(key, task.chatId!))();
    });
}

/** `goTo` shows a chat. */
export function addCard(list: HTMLElement, team: Team, task: TeamTask, goTo: (chatId: string) => unknown): void {
    const question = questionIn(task);
    const column = columnOf(task, question !== undefined);
    const card = add(list, 'li', `team-card is-${column}`);
    const head = add(card, 'div', 'team-card-head');
    const mark = { needs: question ? 'blocked' : 'failed', working: 'working', waiting: 'idle', done: 'finished' }[column];
    add(head, 'span', `chat-mark ${mark}`).setAttribute('aria-hidden', 'true');
    const title = add(head, task.chatId ? 'button' : 'span', 'team-title', task.title);
    title.title = task.chatId ? `Open the chat of: ${task.title}` : task.title;
    if (task.chatId) {
        (title as HTMLButtonElement).type = 'button';
        title.dataset.key = `open ${task.id}`;
        if (task.chatId === state.currentSessionId) title.setAttribute('aria-current', 'true');
        title.addEventListener('click', act(() => goTo(task.chatId!)));
    }
    const facts = add(card, 'p', 'team-facts');
    add(facts, 'span', '', nameOf(task.engineId));
    if (column !== 'waiting') Object.assign(add(facts, 'span', 'team-time', timeText(task, Date.now())).dataset, { task: task.id });
    task.tries.forEach((chatId, at) => {
        const past = add(facts, 'button', 'team-past', `Try ${at + 1}`) as HTMLButtonElement;
        Object.assign(past, { type: 'button', title: 'Open the chat of this earlier try' });
        past.dataset.key = `try ${task.id} ${at}`;
        past.addEventListener('click', act(() => goTo(chatId)));
    });

    if (column === 'waiting') {
        const before = team.tasks.filter(({ id, state: at }) => task.after.includes(id) && at !== 'done').map(({ title: each }) => each);
        add(card, 'p', 'team-note', before.length > 0 ? `After: ${before.join(', ')}` : team.phase === 'paused' ? 'Ready to start' : 'Waits for a free agent');
    } else if (column === 'working') {
        const line = add(card, 'p', 'team-note team-now', task.state === 'joining' ? 'Puts its work with the others' : nowDoing(session(task.chatId)?.messages ?? []));
        line.dataset.task = task.id;
    } else if (column === 'done') {
        if (task.summary) add(card, 'p', 'team-note', asSentence(task.summary));
        add(card, 'p', 'team-facts', resultLine(task));
    } else if (question) {
        addQuestion(card, question);
    } else {
        add(card, 'p', 'team-why', asSentence(task.why));
        if (task.chatId && !task.isClash) addReply(card, team, task);
        const buttons = add(card, 'div', 'team-buttons');
        if (task.chatId) addButton(buttons, 'Open chat', `chat ${task.id}`, () => goTo(task.chatId!));
        addButton(buttons, 'Try again', `again ${task.id}`, () => tryAgain(team, task), !task.chatId || task.isClash).title = 'Start it once more from the newest work of the team, in a new chat';
        // Its work would meet the same lines again.
        if (!task.isClash) addButton(buttons, 'Count as done', `accept ${task.id}`, () => window.dram.teams.accept(team.id, task.id)).title = 'Take what the agent has made, as it is, and go on';
    }
}
