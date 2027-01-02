/**
 * The panel of a team: the plan while it can be changed, and then a board with what each agent does, what needs the
 * user, and what is done.
 *
 * Invariants:
 * - Everything is written as plain text, because it comes from agents.
 * - The board is drawn again with each piece of news. The focus and the place in it stay.
 */
import type { Team } from '../../shared/types/teams.js';
import { onActivity } from '../modules/chat-activity.js';
import { reopen } from '../modules/chats.js';
import { stopCheck } from '../modules/checks.js';
import { closeOtherPanels, registerSidePanels } from '../modules/side-panels.js';
import { stopChat } from '../modules/socket.js';
import { state } from '../modules/state.js';
import { deleteTab, switchTab } from '../modules/tabs.js';
import { columnOf, COLUMNS, nowDoing, phaseText, teamLine, timeText } from '../modules/team-text.js';
import { membershipOf, setBoard, TEAM_EVENT, teamOf } from '../modules/teams.js';
import { registerActions } from '../modules/actions.js';
import { showBringBack } from './bring-back.js';
import { showChoiceDialog } from './dialog-choice.js';
import { add } from './dialog-utils.js';
import { addButton, addCard, asks, questionIn, session, settleQuestions } from './team-card.js';
import { drawPlanForm } from './team-plan-form.js';

const COMMAND = 'show-team';
const TICK_MS = 1000;
const FIELDS = 'input, textarea, select';
const TEXT_FIELDS = 'textarea, input[type=text]';
/** As in canvas.css. */
const OVER_CHAT = '(max-width: 900px)';

const panel = () => document.getElementById('team-panel');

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
    setBoard(shown);
    box.classList.remove('collapsed');
    draw();
    clearInterval(clock);
    clock = setInterval(tick, TICK_MS);
    box.focus();
}

export function closeTeam({ giveFocusBack = true } = {}): void {
    if (shown === null) return;
    shown = null;
    setBoard(null);
    clearInterval(clock);
    panel()?.classList.add('collapsed');
    panel()?.replaceChildren();
    if (giveFocusBack && opener?.isConnected) opener.focus();
    opener = null;
}

export const toggleTeam = (chatId: string): void => { if (shown === null) void openTeam(chatId); else closeTeam(); };

// ---- What the buttons do ---------------------------------------------------

async function goTo(chatId: string): Promise<void> {
    if (!await reopen(chatId)) throw new Error('This chat was deleted.');
    switchTab(chatId);
    // In a narrow window the panel lies over the chat.
    if (window.matchMedia(OVER_CHAT).matches) closeTeam({ giveFocusBack: false });
    document.getElementById('message-input')?.focus();
}

async function stopAll(team: Team): Promise<void> {
    await window.dram.teams.pause(team.id);
    for (const { chatId, state: at } of team.tasks) {
        if (at !== 'working' || !chatId) continue;
        await stopCheck(chatId);
        stopChat(chatId);
    }
}

const chatsOf = (team: Team) => team.tasks.flatMap(({ chatId, tries }) => [...tries, ...(chatId ? [chatId] : [])]);

/** The work is in the project, so the copies only take room. A copy that still holds work of its own stays (worktrees.ts). */
async function tidyUp(team: Team): Promise<void> {
    const chats = chatsOf(team);
    const answer = await showChoiceDialog({
        title: 'Tidy up after this team?',
        message: `This deletes the ${chats.length === 1 ? 'chat of the task' : `${chats.length} chats of the tasks`}, and their separate copies. It cannot be undone. Your project, this board and the chat of the lead stay.`,
        choices: [{ id: 'yes', label: 'Delete them', tone: 'yes', lasting: false }, { id: '', label: 'Keep them', tone: 'no', lasting: false }]
    });
    if (!answer) return;
    if (chats.includes(state.currentSessionId)) await goTo(team.id);
    for (const chatId of chats) await deleteTab(chatId);
}

// ---- Drawing ---------------------------------------------------------------

function addBoard(body: HTMLElement, team: Team): void {
    const done = team.tasks.filter(({ state: at }) => at === 'done').length;
    const bar = add(body, 'div', 'team-bar');
    for (const [name, value] of Object.entries({ role: 'progressbar', 'aria-label': 'Tasks done', 'aria-valuemin': 0, 'aria-valuemax': team.tasks.length, 'aria-valuenow': done })) bar.setAttribute(name, String(value));
    for (const task of team.tasks) add(bar, 'span', `is-${columnOf(task, asks(task))}`);
    add(body, 'p', 'team-line', teamLine(team, asks));

    const buttons = add(body, 'div', 'team-buttons');
    const copy = session(team.id)?.worktree;
    if (team.phase === 'done' && copy && !team.isBrought) addButton(buttons, 'Bring back', 'bring', () => showBringBack(team.id, copy.id), true).title = 'Look at all changes, and put them in your project';
    if (team.isBrought && chatsOf(team).length > 0) addButton(buttons, 'Tidy up...', 'tidy', () => tidyUp(team)).title = 'Delete the chats and the separate copies of the tasks';
    if (team.phase === 'running') addButton(buttons, 'Pause', 'pause', () => window.dram.teams.pause(team.id)).title = 'What is at work goes on, and nothing new starts';
    if (team.phase === 'paused') addButton(buttons, 'Go on', 'pause', () => window.dram.teams.goOn(team.id), true);
    if (team.tasks.some(({ state: at }) => at === 'working')) addButton(buttons, 'Stop all', 'stop', () => stopAll(team)).title = 'Stop every agent of this team now';
    if (team.id !== state.currentSessionId) addButton(buttons, 'Open the lead', 'lead', () => goTo(team.id));

    if (team.phase === 'reviewing') add(body, 'p', 'team-note team-now', nowDoing(session(team.id)?.messages ?? [])).dataset.task = '';

    const board = add(body, 'div', 'team-board');
    for (const { id, title } of COLUMNS) {
        const tasks = team.tasks.filter((task) => columnOf(task, asks(task)) === id);
        if (tasks.length === 0) continue;
        const column = add(board, 'section', `team-column is-${id}`);
        const head = add(column, 'h3', 'team-column-title', title);
        add(head, 'span', 'team-count', String(tasks.length));
        const list = add(column, 'ul', 'team-cards');
        for (const task of tasks) addCard(list, team, task, goTo);
    }
}

function draw(focus?: string): void {
    const box = panel();
    const team = shown === null ? undefined : teamOf(shown);
    if (!box || shown === null) return;
    if (!team) return closeTeam();
    const before = box.contains(document.activeElement) ? document.activeElement as HTMLInputElement : null;
    const key = focus ?? before?.dataset.key;
    const place: [number, number] | null = focus === undefined && before?.matches(TEXT_FIELDS) ? [before.selectionStart ?? 0, before.selectionEnd ?? 0] : null;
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
    const status = add(body, 'p', 'agents-status', [team.problem, team.problem ? '' : phaseText(team)].filter(Boolean).join(' '));
    status.setAttribute('role', 'status');
    if (team.problem) status.dataset.tone = 'bad';
    if (team.phase === 'draft') drawPlanForm(body, team, draw);
    else if (team.phase === 'planning') add(body, 'p', 'team-note team-now', nowDoing(session(team.id)?.messages ?? [])).dataset.task = '';
    else addBoard(body, team);
    settleQuestions(team);

    body.scrollTop = scroll;
    const now = key ? [...body.querySelectorAll<HTMLInputElement>('[data-key]')].find(({ dataset }) => dataset.key === key) : undefined;
    now?.focus({ preventScroll: focus === undefined });
    if (now && place && now.matches(TEXT_FIELDS)) now.setSelectionRange(...place);
    // What had the focus is gone. The keyboard goes on from here.
    if (before && !now) box.focus({ preventScroll: true });
}

/** Only the words that change by themselves, so that nothing moves under the pointer. */
function tick(): void {
    const team = shown === null ? undefined : teamOf(shown);
    if (!team) return;
    const find = (id: string | undefined) => team.tasks.find((task) => task.id === id);
    for (const each of panel()?.querySelectorAll<HTMLElement>('.team-time') ?? []) {
        const task = find(each.dataset.task);
        if (task) each.textContent = timeText(task, Date.now());
    }
    for (const each of panel()?.querySelectorAll<HTMLElement>('.team-now') ?? []) {
        // The line of the lead names no task.
        const task = find(each.dataset.task);
        if (task?.state !== 'joining') each.textContent = nowDoing(session(task ? task.chatId : team.id)?.messages ?? []);
    }
}

/** News about a chat never takes a field away in which the user types. */
function follow(): void {
    if (shown !== null && !panel()?.querySelector(`:is(${FIELDS}):focus`)) draw();
}

/** One question can follow another in the same chat, which changes no state. */
let asked = '';
function followQuestions(): void {
    const now = shown === null ? '' : (teamOf(shown)?.tasks ?? []).map((task) => questionIn(task)?.requestId).join();
    if (now === asked) return;
    asked = now;
    follow();
}

function followChat(): void {
    const team = membershipOf(state.currentSessionId)?.team;
    if (shown !== null && team) setBoard(shown = team.id);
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
    onActivity(followQuestions);
}
