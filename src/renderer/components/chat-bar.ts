/**
 * The row above a chat: which agent it talks to, and in which folder that agent works.
 *
 * Invariant: both can change only until the agent has answered. Another agent, or the same one in another
 * folder, would know nothing of what was said.
 */
import type { ChatRecord } from '../../shared/types/chat.js';
import { engineIdOf, engineOf } from '../modules/chat-engines.js';
import { CHECK_EVENT, checkOf } from '../modules/checks.js';
import { getDefaultFolder, getProblem, placeChat, reopen } from '../modules/chats.js';
import { elements } from '../modules/elements.js';
import { humanizeError } from '../modules/errors.js';
import { otherSide } from '../modules/pairs.js';
import { state } from '../modules/state.js';
import { switchTab } from '../modules/tabs.js';
import { membershipOf, TEAM_EVENT } from '../modules/teams.js';
import { isWaiting } from '../modules/turns.js';
import { addSystemMessage } from '../modules/utils.js';
import { NO_SANDBOX } from '../modules/worktree-text.js';
import { forgetReasons, isMaking, whyNoWorktree } from '../modules/worktrees.js';
import { showAgents } from './agents-window.js';
import { showBringBack } from './bring-back.js';
import { toggleChanges } from './changes-panel.js';
import { toggleTree } from './tree-panel.js';
import { toggleTeam } from './team-panel.js';
import { showCheckDialog } from './check-dialog.js';
import { showCompare } from './compare-dialog.js';
import { showChoiceDialog } from './dialog-choice.js';
import { add } from './dialog-utils.js';
import { showToast } from './dialog-toast.js';
import { showHandover, takeFindingsBack } from './handover-dialog.js';
import { showSavedChats } from './saved-chats.js';
import { askToMakeWorktree, mayLeaveWorktree } from './worktree-dialogs.js';

const STARTED = 'This chat has started. Open a new chat to use another agent or folder.';
const COMPARED = 'This chat is one side of a comparison, so its agent and folder stay as they are.';

const IN_TEAM = 'This chat is part of a team, so its agent and folder stay as they are.';

/** Why the agent and the folder cannot change, or null. */
const lockOf = ({ id, started, pair }: ChatRecord) => (pair ? COMPARED : membershipOf(id) ? IN_TEAM : started ? STARTED : null);

const current = () => state.sessions.find(({ id }) => id === state.currentSessionId);
const lastPart = (folder: string) => folder.split(/[\\/]/).filter(Boolean).pop() || folder;

function makeButton(label: string, value: string, title: string, lock: string | null, onPress: () => Promise<void>, onLocked?: () => Promise<void>) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'chat-bar-button';
    button.title = lock ? `${title}\n${lock}` : title;
    button.disabled = lock !== null && !onLocked;
    const name = document.createElement('span');
    name.className = 'chat-bar-label';
    name.textContent = label;
    button.append(name, value);
    const report = (err: unknown) => { showToast({ message: humanizeError(err), type: 'error' }); };
    button.addEventListener('click', () => {
        if (lock) {
            onLocked?.().catch(report);
            return;
        }
        if (isWaiting(state.currentSessionId)) {
            showToast({ message: 'Wait for the answer, or stop it first.', type: 'info' });
            return;
        }
        onPress().catch(report);
    });
    return button;
}

/** No engine has this id, because of the space. */
const MANAGE = 'manage agents';

async function chooseAgent(chatId: string) {
    const { engines } = await window.dram.gateway.getEngines();
    const usable = engines.filter(({ id, isAvailable }) => isAvailable || id === engineIdOf(chatId));
    const engineId = await showChoiceDialog({
        title: 'Which agent is this chat with?',
        message: 'Only this chat changes.',
        choices: [
            ...usable.map(({ id, name }) => ({ id, label: name, tone: id === engineIdOf(chatId) ? 'yes' as const : 'no' as const, lasting: false })),
            { id: MANAGE, label: 'Add or manage agents...', tone: 'no', lasting: false }
        ]
    });
    if (engineId === MANAGE) return showAgents();
    if (engineId && engineId !== engineIdOf(chatId)) await placeChat(chatId, { engineId });
}

async function chooseFolder(chatId: string, folder: string) {
    const { canceled, filePaths } = await window.dram.dialog.showOpenDialog({
        title: 'Folder for this chat', defaultPath: folder || undefined, properties: ['openDirectory']
    });
    if (!canceled && filePaths?.[0]) await moveChat(chatId, filePaths[0]);
}

async function moveChat(chatId: string, folder: string) {
    const worktree = state.sessions.find(({ id }) => id === chatId)?.worktree;
    if (!worktree || await mayLeaveWorktree(worktree.id)) await placeChat(chatId, { folder });
}

/** The folder, and if the chat works in a separate copy of it. */
function addPlace(bar: HTMLElement, chat: ChatRecord) {
    const { id, folder, worktree } = chat;
    const lock = lockOf(chat);
    const own = worktree?.folder || folder || getDefaultFolder();
    const why = lock || worktree ? null : whyNoWorktree(id);
    bar.append(makeButton('Folder', lastPart(own), why ? `${own}\nNo separate copy, and no Compare: ${why}` : own, lock, () => chooseFolder(id, own)));
    const about = worktree ? `This chat works in ${folder}, a separate copy of the project. ${NO_SANDBOX}` : '';
    if (lock) {
        if (worktree) add(bar, 'span', 'chat-bar-mark', 'Separate copy').title = about;
    } else if (isMaking(id)) {
        const button = makeButton('Separate copy', 'is being made', 'A large project takes a while', null, async () => { });
        button.disabled = true;
        bar.append(button);
    } else if (worktree || why === null) {
        const button = makeButton('Separate copy', worktree ? 'on' : 'off', about || 'Let the agent work in a copy of the project, so that your own folder stays as it is', null,
            () => (worktree ? moveChat(id, worktree.folder) : askToMakeWorktree(id)));
        button.setAttribute('aria-pressed', String(Boolean(worktree)));
        bar.append(button);
        addAction(bar, 'compare', 'Compare', 'Give one message to two agents, each in its own separate copy, and keep the result you like', () => whenDone(id, () => showCompare(id)));
    }
}

/** The other side of this comparison was closed. */
async function showBothSides(chatId: string, other: string) {
    if (await reopen(other)) switchTab(chatId);
}

/** A button that works on the chat as it is, whether it has started or not. */
function addAction(bar: HTMLElement, name: string, text: string, title: string, onPress: () => void | Promise<void>) {
    const button = add(bar, 'button', `chat-bar-button chat-bar-${name}`, text) as HTMLButtonElement;
    button.type = 'button';
    button.title = title;
    button.addEventListener('click', () => {
        Promise.resolve(onPress()).catch((err) => { showToast({ message: humanizeError(err), type: 'error' }); });
    });
}

/** What was said and done has to be whole before it can go to another chat. */
function whenDone(chatId: string, act: () => Promise<void>): void | Promise<void> {
    if (!isWaiting(chatId)) return act();
    showToast({ message: 'Wait for the answer, or stop it first.', type: 'info' });
}

/** Says why DRAM's list of tool servers does nothing here, for an agent that does not get it. */
const TOOLS_NOTE = { shared: '', own: '\nIt keeps its own tools, and does not use the list in DRAM.', none: '\nIt has no tools.' };

function render() {
    const bar = document.getElementById('chat-bar');
    const chat: (ChatRecord & { id: string }) | undefined = current();
    if (!bar || !chat) return;
    // The buttons are made again, and the keyboard must not lose its place.
    const buttons = () => [...bar.querySelectorAll<HTMLElement>('.chat-bar-button, .chat-bar-mark')];
    const focused = buttons().indexOf(document.activeElement as HTMLElement);
    const engine = engineOf(chat.id);
    const isReview = chat.from?.kind === 'review';
    const agentName = engine?.name || (engineIdOf(chat.id) ? 'not available any more' : 'none');
    bar.replaceChildren(makeButton('Agent', agentName, `The agent of this chat${lockOf(chat) ? '. Press to add or manage agents' : ''}${engine ? TOOLS_NOTE[engine.tools] ?? '' : ''}`, lockOf(chat), () => chooseAgent(chat.id), showAgents));
    if (engine?.usesFolder) addPlace(bar, chat);
    if (isReview) {
        const mark = add(bar, 'span', 'chat-bar-mark', 'Review only');
        mark.title = 'DRAM refuses every edit that this agent asks for, and tells you if the folder changed all the same';
    }
    // A reviewer must not be told to mend what fails.
    if (engine?.usesFolder && !isReview) {
        const check = checkOf(chat.id);
        const done = add(bar, 'button', 'chat-bar-button chat-bar-check') as HTMLButtonElement;
        done.type = 'button';
        done.title = check?.isOn ? `After each turn that changes a file, DRAM runs this here:\n${check.command}` : 'Name a command that must pass. DRAM runs it after each turn that changes a file';
        add(done, 'span', 'chat-bar-label', 'Done when');
        add(done, 'span', 'chat-bar-command', check?.isOn ? check.command : 'not set');
        done.addEventListener('click', () => showCheckDialog(chat.id));
    }
    const actions = add(bar, 'div', 'chat-bar-actions');
    const member = membershipOf(chat.id);
    if (member) addAction(actions, 'team', 'Team', `Show what each agent of this team does.\nGoal: ${member.team.goal.slice(0, 300)}`, () => toggleTeam(chat.id));
    else if (!chat.pair) addAction(actions, 'start-team', 'Team', 'Split a goal over several agents that work at the same time', async () => (await import('./team-dialog.js')).showTeamDialog(chat.id));
    if (engine?.usesFolder) addAction(actions, 'changes', 'Changes', 'Show what each turn changed in the folder, and undo it', () => toggleChanges(chat.id));
    if (chat.started || chat.from) addAction(actions, 'tree', 'Tree', 'Show what was asked here, and the chats that came from each other. Jump back to a message, and branch', () => toggleTree(chat.id));
    const { worktree, pair } = chat;
    const isBeside = otherSide(chat.id) !== null;
    if (pair && !isBeside) addAction(actions, 'both', 'Show both sides', 'Open the other side of this comparison too', () => showBothSides(chat.id, pair.with));
    // While both sides are shown, each one has "Keep this one".
    // DRAM brings the work of a worker back to the team by itself.
    if (!isBeside && chat.started && engine?.usesFolder && worktree && !isReview && (!member?.task || member.isPast)) {
        addAction(actions, 'bring-back', 'Bring back', `Put the work from the separate copy in ${worktree.folder}`, () => whenDone(chat.id, () => showBringBack(chat.id, worktree.id)));
    }
    if (chat.started && isReview) {
        addAction(actions, 'findings', 'Use findings', 'Put this review in the message box of the chat that it is about', () => whenDone(chat.id, () => takeFindingsBack(chat.id)));
    }
    if (chat.started) addAction(actions, 'handover', 'Hand over', 'Let another agent go on, start again or review this', () => whenDone(chat.id, () => showHandover(chat.id)));
    buttons()[focused]?.focus();
}

export function initChatBar() {
    document.getElementById('btn-saved-chats')?.addEventListener('click', () => { void showSavedChats(); });
    window.addEventListener('dram:session:changed', () => { forgetReasons(); render(); });
    window.addEventListener('dram:chat:changed', render);
    window.addEventListener(CHECK_EVENT, render);
    window.addEventListener(TEAM_EVENT, render);
    render();
    const problem = getProblem();
    if (problem) addSystemMessage(elements, problem);
}
