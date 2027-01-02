/**
 * The panel of a team: the plan while it can be changed, and then a board with what each agent does, what needs the
 * user, and what is done.
 *
 * Invariants:
 * - Everything is written as plain text, because it comes from agents.
 * - The board is drawn again with each piece of news. The focus and the place in it stay.
 */
import type { Team, TeamTask } from '../../shared/types/teams.js';
import { plainError } from '../modules/agent-text.js';
import { getEngines } from '../modules/chat-engines.js';
import { statusOfChat } from '../modules/chat-watch.js';
import { reopen } from '../modules/chats.js';
import { stopCheck } from '../modules/checks.js';
import { closeOtherPanels, registerSidePanels } from '../modules/side-panels.js';
import { stopChat } from '../modules/socket.js';
import { state } from '../modules/state.js';
import { switchTab } from '../modules/tabs.js';
import { columnOf, COLUMNS, nowDoing, PHASES, resultLine, teamLine, timeText } from '../modules/team-text.js';
import { membershipOf, TEAM_EVENT, teamOf } from '../modules/teams.js';
import { registerActions } from '../modules/actions.js';
import { showBringBack } from './bring-back.js';
import { showChoiceDialog } from './dialog-choice.js';
import { showToast } from './dialog-toast.js';
import { add } from './dialog-utils.js';
import { drawPlanForm } from './team-plan-form.js';

const COMMAND = 'show-team';
const TICK_MS = 1000;
const FIELDS = 'input, textarea, select';

const panel = () => document.getElementById('team-panel');
const session = (id: string | null) => state.sessions.find((each) => each.id === id);
const nameOf = (engineId: string) => getEngines().find(({ id }) => id === engineId)?.name ?? 'An agent that is gone';
const asks = ({ chatId }: TeamTask) => chatId !== null && statusOfChat(chatId) === 'blocked';

/** The team on screen, by its lead. Null when the panel is closed. */
let shown: string | null = null;
let opener: HTMLElement | null = null;
let clock: ReturnType<typeof setInterval> | undefined;

// ---- Opening and closing ---------------------------------------------------

export async function openTeam(chatId: string): Promise<void> {
    const box = panel();
    const team = membershipOf(chatId)?.team;
    if (!box || !team) return;
    closeOtherPanels(COMMAND);
    if (shown === null) opener = document.activeElement as HTMLElement | null;
    shown = team.id;
    box.classList.remove('collapsed');
    draw();
    clearInterval(clock);
    clock = setInterval(tick, TICK_MS);
    box.focus();
}

export function closeTeam({ giveFocusBack = true } = {}): void {
    if (shown === null) return;
    shown = null;
    clearInterval(clock);
    panel()?.classList.add('collapsed');
    panel()?.replaceChildren();
    if (giveFocusBack && opener?.isConnected) opener.focus();
    opener = null;
}

export const toggleTeam = (chatId: string): void => { if (shown === null) void openTeam(chatId); else closeTeam(); };

// ---- What the buttons do ---------------------------------------------------

const act = (work: () => unknown) => () => {
    Promise.resolve().then(work).catch((err) => showToast({ message: plainError(err), type: 'error' }));
};

async function goTo(chatId: string): Promise<void> {
    if (await reopen(chatId)) switchTab(chatId);
    else showToast({ message: 'This chat was deleted.', type: 'error' });
}

async function stopAll(team: Team): Promise<void> {
    await window.dram.teams.pause(team.id);
    for (const { chatId, state: at } of team.tasks) {
        if (at !== 'working' || !chatId) continue;
        await stopCheck(chatId);
        stopChat(chatId);
    }
}

async function tryAgain(team: Team, task: TeamTask): Promise<void> {
    const engineId = team.workers.length === 1 ? team.workers[0] : await showChoiceDialog({
        title: `Who tries "${task.title}" again?`,
        message: 'The agent gets a new copy with the newest work of the team. The chat of the last try stays.',
        choices: team.workers.map((id) => ({ id, label: nameOf(id), tone: id === task.engineId ? 'yes' as const : 'no' as const, lasting: false }))
    });
    if (engineId) await window.dram.teams.tryAgain(team.id, task.id, engineId);
}

// ---- Drawing ---------------------------------------------------------------

function addButton(parent: HTMLElement, text: string, key: string, onPress: () => unknown, isMain = false): HTMLButtonElement {
    const button = add(parent, 'button', `dialog-choice-button${isMain ? ' yes' : ''}`, text) as HTMLButtonElement;
    button.type = 'button';
    button.dataset.key = key;
    button.addEventListener('click', act(onPress));
    return button;
}

function addCard(list: HTMLElement, team: Team, task: TeamTask): void {
    const column = columnOf(task, asks(task));
    const card = add(list, 'li', `team-card is-${column}`);
    const head = add(card, 'div', 'team-card-head');
    const mark = { needs: asks(task) ? 'blocked' : 'failed', working: 'working', waiting: 'idle', done: 'finished' }[column];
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

    if (column === 'waiting') {
        const before = team.tasks.filter(({ id, state: at }) => task.after.includes(id) && at !== 'done').map(({ title: each }) => each);
        add(card, 'p', 'team-note', before.length > 0 ? `After: ${before.join(', ')}` : team.phase === 'paused' ? 'Ready to start' : 'Waits for a free agent');
    } else if (column === 'working') {
        const line = add(card, 'p', 'team-note team-now', task.state === 'joining' ? 'Puts its work with the others' : nowDoing(session(task.chatId)?.messages ?? []));
        line.dataset.task = task.id;
    } else if (column === 'done') {
        if (task.summary) add(card, 'p', 'team-note', task.summary);
        add(card, 'p', 'team-facts', resultLine(task));
    } else {
        add(card, 'p', 'team-why', task.state === 'stuck' ? task.why : 'The agent asks for your permission or an answer.');
        const buttons = add(card, 'div', 'team-buttons');
        if (task.chatId) addButton(buttons, asks(task) ? 'Answer' : 'Open chat', `chat ${task.id}`, () => goTo(task.chatId!), true);
        if (task.state === 'stuck') {
            addButton(buttons, 'Try again', `again ${task.id}`, () => tryAgain(team, task), !task.chatId);
            addButton(buttons, 'Count as done', `accept ${task.id}`, () => window.dram.teams.accept(team.id, task.id)).title = 'Take what the agent has made, as it is, and go on';
        }
    }
}

function addBoard(body: HTMLElement, team: Team): void {
    const done = team.tasks.filter(({ state: at }) => at === 'done').length;
    const bar = add(body, 'div', 'team-bar');
    for (const [name, value] of Object.entries({ role: 'progressbar', 'aria-label': 'Tasks done', 'aria-valuemin': 0, 'aria-valuemax': team.tasks.length, 'aria-valuenow': done })) bar.setAttribute(name, String(value));
    for (const task of team.tasks) add(bar, 'span', `is-${columnOf(task, asks(task))}`);
    add(body, 'p', 'team-line', teamLine(team, asks));

    const buttons = add(body, 'div', 'team-buttons');
    const copy = session(team.id)?.worktree;
    if (team.phase === 'done' && copy) addButton(buttons, 'Bring back', 'bring', () => showBringBack(team.id, copy.id), true).title = 'Look at all changes, and put them in your project';
    if (team.phase === 'running') addButton(buttons, 'Pause', 'pause', () => window.dram.teams.pause(team.id)).title = 'What is at work goes on, and nothing new starts';
    if (team.phase === 'paused') addButton(buttons, 'Go on', 'pause', () => window.dram.teams.goOn(team.id), true);
    if (team.tasks.some(({ state: at }) => at === 'working')) addButton(buttons, 'Stop all', 'stop', () => stopAll(team)).title = 'Stop every agent of this team now';
    if (team.id !== state.currentSessionId) addButton(buttons, 'Open the lead', 'lead', () => goTo(team.id));

    const board = add(body, 'div', 'team-board');
    for (const { id, title } of COLUMNS) {
        const tasks = team.tasks.filter((task) => columnOf(task, asks(task)) === id);
        if (tasks.length === 0) continue;
        const column = add(board, 'section', `team-column is-${id}`);
        const head = add(column, 'h3', 'team-column-title', title);
        add(head, 'span', 'team-count', String(tasks.length));
        const list = add(column, 'ul', 'team-cards');
        for (const task of tasks) addCard(list, team, task);
    }
}

function draw(focus?: string): void {
    const box = panel();
    const team = shown === null ? undefined : teamOf(shown);
    if (!box || shown === null) return;
    if (!team) return closeTeam();
    const before = box.contains(document.activeElement) ? document.activeElement as HTMLInputElement : null;
    const key = focus ?? before?.dataset.key;
    const scroll = box.querySelector('.team-body')?.scrollTop ?? 0;

    box.replaceChildren();
    const header = add(box, 'div', 'canvas-panel-header');
    add(header, 'h2', 'canvas-panel-title', 'Team');
    const close = add(header, 'button', 'canvas-header-btn', '×') as HTMLButtonElement;
    Object.assign(close, { type: 'button', title: 'Close' });
    close.setAttribute('aria-label', 'Close the team');
    close.addEventListener('click', () => closeTeam());
    const body = add(box, 'div', 'changes-body team-body');
    add(body, 'p', 'team-goal', team.goal).title = team.goal;
    const status = add(body, 'p', 'agents-status', [team.problem, team.problem ? '' : PHASES[team.phase]].filter(Boolean).join(' '));
    status.setAttribute('role', 'status');
    if (team.problem) status.dataset.tone = 'bad';
    if (team.phase === 'draft') drawPlanForm(body, team, draw);
    else if (team.phase === 'planning') add(body, 'p', 'team-note team-now', nowDoing(session(team.id)?.messages ?? [])).dataset.task = '';
    else addBoard(body, team);

    body.scrollTop = scroll;
    if (key) [...body.querySelectorAll<HTMLElement>('[data-key]')].find(({ dataset }) => dataset.key === key)?.focus();
}

/** Only the words that change by themselves, so that nothing moves under the pointer. */
function tick(): void {
    const team = shown === null ? undefined : teamOf(shown);
    if (!team) return;
    const find = (id = '') => team.tasks.find((task) => task.id === id);
    for (const each of panel()?.querySelectorAll<HTMLElement>('.team-time') ?? []) {
        const task = find(each.dataset.task);
        if (task) each.textContent = timeText(task, Date.now());
    }
    for (const each of panel()?.querySelectorAll<HTMLElement>('.team-now') ?? []) {
        const task = find(each.dataset.task);
        if (task?.state !== 'joining') each.textContent = nowDoing(session(task?.chatId ?? team.id)?.messages ?? []);
    }
}

/** News about a chat never takes a field away in which the user types. */
function follow(): void {
    if (shown !== null && !panel()?.querySelector(`:is(${FIELDS}):focus`)) draw();
}

function followChat(): void {
    const team = membershipOf(state.currentSessionId)?.team;
    if (shown !== null && team) shown = team.id;
    follow();
}

export function initTeamPanel(): void {
    const isMember = () => membershipOf(state.currentSessionId) !== null;
    registerSidePanels('team', () => [{
        id: COMMAND,
        title: 'Show the team',
        group: 'Chat',
        keys: 'Ctrl+Shift+U',
        words: 'swarm agents board tasks kanban parallel',
        isReady: () => shown !== null || isMember(),
        isOpen: () => shown !== null,
        open: () => openTeam(state.currentSessionId),
        close: (isReplaced) => closeTeam({ giveFocusBack: !isReplaced })
    }]);
    registerActions('team', () => [{
        id: 'start-team', title: 'Start a team of agents', group: 'Chat', words: 'swarm multi parallel lead plan split tasks',
        run: async () => (await import('./team-dialog.js')).showTeamDialog(state.currentSessionId)
    }]);
    panel()?.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        closeTeam();
    });
    window.addEventListener(TEAM_EVENT, (event: any) => { if (event.detail.id === shown) draw(); });
    window.addEventListener('dram:session:changed', followChat);
    window.addEventListener('dram:chat:status', follow);
}
