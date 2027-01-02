/**
 * The Changes panel beside the chat: which turn it shows, and following the chat. changes-turn.ts draws the turn.
 *
 * Invariant: everything is written as plain text, never as HTML, because it comes from files and agents.
 */
import { reportedFiles } from '../../shared/changed-files.js';
import { ALL_TURNS } from '../../shared/types/changes.js';
import { plainError } from '../modules/agent-text.js';
import { CHANGES_EVENT } from '../modules/changes.js';
import { turnText } from '../modules/changes-text.js';
import { engineOf } from '../modules/chat-engines.js';
import { closeOtherPanels, registerSidePanels } from '../modules/side-panels.js';
import { state } from '../modules/state.js';
import { addFile } from './changes-file.js';
import { showLines } from './changes-lines.js';
import { drawTurn, OPEN_UP_TO } from './changes-turn.js';
import { add } from './dialog-utils.js';

const COMMAND = 'show-changes';

const api = () => window.dram.changes;
const panel = () => document.getElementById('changes-panel');

/** What the panel shows. Null when it is closed. Also tells a late answer that the user moved on. */
let view: { chatId: string; turnId: string | null; isFollowing: boolean } | null = null;
let opener: HTMLElement | null = null;

const session = (chatId: string) => state.sessions.find(({ id }) => id === chatId);

// ---- Opening and closing ---------------------------------------------------

/** Without a turn, the newest one. */
export async function openChanges(chatId: string, turnId: string | null = null): Promise<void> {
    const box = panel();
    if (!box) return;
    closeOtherPanels(COMMAND);
    if (!view) opener = document.activeElement as HTMLElement | null;
    box.classList.remove('collapsed');
    await load(chatId, turnId);
    box.focus();
}

export function closeChanges({ giveFocusBack = true } = {}): void {
    if (!view) return;
    view = null;
    const box = panel();
    box?.classList.add('collapsed');
    box?.replaceChildren();
    if (giveFocusBack && opener?.isConnected) opener.focus();
    opener = null;
}

export const toggleChanges = (chatId: string) => (view ? closeChanges() : void openChanges(chatId));

// ---- Drawing ---------------------------------------------------------------

function drawFrame(box: HTMLElement) {
    box.replaceChildren();
    const header = add(box, 'div', 'canvas-panel-header');
    add(header, 'h2', 'canvas-panel-title', 'Changes');
    const picker = add(header, 'select', 'changes-picker hidden') as HTMLSelectElement;
    picker.setAttribute('aria-label', 'Turn');
    const close = add(header, 'button', 'canvas-header-btn', '×') as HTMLButtonElement;
    close.type = 'button';
    close.title = 'Close';
    close.setAttribute('aria-label', 'Close the changes');
    close.addEventListener('click', () => closeChanges());
    const body = add(box, 'div', 'changes-body');
    const status = add(body, 'p', 'agents-status');
    status.setAttribute('role', 'status');
    return { picker, body, status };
}

async function load(chatId: string, turnId: string | null, message = ''): Promise<void> {
    const box = panel();
    if (!box) return;
    const mine = view = { chatId, turnId, isFollowing: turnId === null };
    const { picker, body, status } = drawFrame(box);
    status.textContent = message || 'Looking at the changes.';
    try {
        const { turns, problem } = await api().list(chatId);
        if (view !== mine) return;
        const isAll = turnId === ALL_TURNS && turns.length > 0;
        const turn = isAll ? { id: ALL_TURNS } : turnId ? turns.find(({ id }) => id === turnId) : turns[0];
        mine.turnId = turnId ?? turn?.id ?? null;
        mine.isFollowing = !turn || isAll || turn === turns[0];
        if (turns.length > 0) {
            picker.classList.remove('hidden');
            if (turns.length > 1 || isAll) picker.add(new Option(`All ${turns.length} turns of this chat`, ALL_TURNS, false, isAll));
            if (!turn) picker.add(new Option('A turn without copies', '', true, true));
            for (const each of turns) picker.add(new Option(turnText(each), each.id, false, each === turn));
            picker.addEventListener('change', () => { if (picker.value) void load(chatId, picker.value); });
        }
        if (!turn) {
            status.textContent = message;
            drawWithoutCopies(body, chatId, turnId, problem);
            return;
        }
        const changes = await api().show(chatId, turn.id);
        if (view !== mine) return;
        status.textContent = message;
        drawTurn({
            chatId, turnId: turn.id, body,
            say: (words) => { status.textContent = words; },
            isShown: () => view === mine,
            reload: async (words) => {
                if (view !== mine) return;
                await load(chatId, turn.id, words);
                panel()?.focus();
            }
        }, changes);
    } catch (err) {
        if (view !== mine) return;
        status.textContent = [message, plainError(err)].filter(Boolean).join('\n');
        status.dataset.tone = 'bad';
    }
}

/** What the agent said is better than nothing, but there is nothing to put back. */
function drawWithoutCopies(body: HTMLElement, chatId: string, turnId: string | null, problem: string | null): void {
    const messages: any[] = session(chatId)?.messages ?? [];
    const reply = turnId ? messages.find((msg) => msg.changes?.id === turnId) : [...messages].reverse().find((msg) => reportedFiles(msg.parts).length > 0);
    const files = reportedFiles(reply?.parts);
    const why = reply?.changes?.problem ?? problem;
    if (files.length === 0) {
        add(body, 'p', 'changes-hint', why ?? (turnId ? 'DRAM does not have the copies of this turn any more.' : 'No turn has changed a file in this folder yet.'));
        return;
    }
    add(body, 'p', 'changes-hint', `This is what the agent reported. It cannot be undone here. ${why ?? 'DRAM does not have the copies of this turn any more.'}`);
    for (const { path, lines, isCut } of files) {
        const { content } = addFile(body, path, '', lines.length <= OPEN_UP_TO, () => undefined);
        showLines(content, path, { lines, isCut, isOnlyLineEnds: false });
    }
}

// ---- Following the chat ----------------------------------------------------

function followChat(): void {
    if (!view || view.chatId === state.currentSessionId) return;
    if (engineOf(state.currentSessionId)?.usesFolder) void load(state.currentSessionId, null);
    else closeChanges({ giveFocusBack: false });
}

export function initChangesPanel(): void {
    registerSidePanels('changes', () => [{
        id: COMMAND,
        title: 'Show what each turn changed',
        group: 'Chat',
        keys: 'Ctrl+Shift+G',
        words: 'diff undo files',
        // The button is there only while the agent of this chat works in a folder.
        isReady: () => document.querySelector<HTMLButtonElement>('.chat-bar-changes')?.disabled === false,
        isOpen: () => view !== null,
        open: () => openChanges(state.currentSessionId),
        close: (isReplaced) => closeChanges({ giveFocusBack: !isReplaced })
    }]);
    window.addEventListener('dram:session:changed', followChat);
    window.addEventListener(CHANGES_EVENT, (event: any) => {
        // Never take a turn away that the user looks back at, or a note that is not finished.
        if (view?.chatId !== event.detail.chatId || !view.isFollowing || panel()?.querySelector('.changes-note')) return;
        void load(view.chatId, view.turnId === ALL_TURNS ? ALL_TURNS : null);
    });
    panel()?.addEventListener('keydown', (event) => { if (event.key === 'Escape') closeChanges(); });
}
