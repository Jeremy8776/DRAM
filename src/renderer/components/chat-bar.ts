/**
 * The row above a chat: which agent it talks to, and in which folder that agent works.
 *
 * Invariant: both can change only until the agent has answered. Another agent, or the same one in another
 * folder, would know nothing of what was said.
 */
import type { ChatRecord } from '../../shared/types/chat.js';
import { engineIdOf, engineOf } from '../modules/chat-engines.js';
import { CHECK_EVENT, checkOf } from '../modules/checks.js';
import { getDefaultFolder, getProblem, placeChat } from '../modules/chats.js';
import { elements } from '../modules/elements.js';
import { humanizeError } from '../modules/errors.js';
import { state } from '../modules/state.js';
import { isWaiting } from '../modules/turns.js';
import { addSystemMessage } from '../modules/utils.js';
import { showAgents } from './agents-window.js';
import { toggleChanges } from './changes-panel.js';
import { showCheckDialog } from './check-dialog.js';
import { showChoiceDialog } from './dialog-choice.js';
import { add } from './dialog-utils.js';
import { showToast } from './dialog-toast.js';
import { showHandover, takeFindingsBack } from './handover-dialog.js';
import { showSavedChats } from './saved-chats.js';

const STARTED = 'This chat has started. Open a new chat to use another agent or folder.';

const current = () => state.sessions.find(({ id }) => id === state.currentSessionId);
const lastPart = (folder: string) => folder.split(/[\\/]/).filter(Boolean).pop() || folder;

function makeButton(label: string, value: string, title: string, isLocked: boolean, onPress: () => Promise<void>, onLocked?: () => Promise<void>) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'chat-bar-button';
    button.title = isLocked ? `${title}\n${STARTED}` : title;
    button.disabled = isLocked && !onLocked;
    const name = document.createElement('span');
    name.className = 'chat-bar-label';
    name.textContent = label;
    button.append(name, value);
    const report = (err: unknown) => { showToast({ message: humanizeError(err), type: 'error' }); };
    button.addEventListener('click', () => {
        if (isLocked) {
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
    if (!canceled && filePaths?.[0]) await placeChat(chatId, { folder: filePaths[0] });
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
    const focused = [...bar.children].indexOf(document.activeElement!);
    const engine = engineOf(chat.id);
    const isReview = chat.from?.kind === 'review';
    const folder = chat.folder || getDefaultFolder();
    const agentName = engine?.name || (engineIdOf(chat.id) ? 'not available any more' : 'none');
    bar.replaceChildren(makeButton('Agent', agentName, `The agent of this chat${chat.started ? '. Press to add or manage agents' : ''}${engine ? TOOLS_NOTE[engine.tools] ?? '' : ''}`, chat.started, () => chooseAgent(chat.id), showAgents));
    if (engine?.usesFolder) {
        bar.append(makeButton('Folder', lastPart(folder), folder, chat.started, () => chooseFolder(chat.id, folder)));
    }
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
    if (engine?.usesFolder) addAction(bar, 'changes', 'Changes', 'Show what each turn changed in the folder, and undo it', () => toggleChanges(chat.id));
    if (chat.started && isReview) {
        addAction(bar, 'findings', 'Use findings', 'Put this review in the message box of the chat that it is about', () => whenDone(chat.id, () => takeFindingsBack(chat.id)));
    }
    if (chat.started) addAction(bar, 'handover', 'Hand over', 'Let another agent go on, start again or review this', () => whenDone(chat.id, () => showHandover(chat.id)));
    (bar.children[focused] as HTMLElement | undefined)?.focus();
}

export function initChatBar() {
    document.getElementById('btn-saved-chats')?.addEventListener('click', () => { void showSavedChats(); });
    window.addEventListener('dram:session:changed', render);
    window.addEventListener('dram:chat:changed', render);
    window.addEventListener(CHECK_EVENT, render);
    render();
    const problem = getProblem();
    if (problem) addSystemMessage(elements, problem);
}
