/**
 * The Changes panel beside the chat: what a turn changed in the chat's folder, and undoing it.
 *
 * Invariants:
 * - Nothing is undone without a question that names each file.
 * - A file that changed after the turn is overwritten only when the user chose that, for the content that DRAM
 *   looked at just before it asked.
 * - Everything is written as plain text, never as HTML, because it comes from files and agents.
 */
import { inReadingOrder, reportedFiles } from '../../shared/changed-files.js';
import type { ChangedFile, TurnChanges, UndoResult } from '../../shared/types/changes.js';
import { plainError } from '../modules/agent-text.js';
import { CHANGES_EVENT } from '../modules/changes.js';
import { filesText, resultText, turnText, undoPlan } from '../modules/changes-text.js';
import { engineOf } from '../modules/chat-engines.js';
import { state } from '../modules/state.js';
import { showLines } from './changes-lines.js';
import { showChoiceDialog } from './dialog-choice.js';
import { add } from './dialog-utils.js';

/** More lines than this, and the files start closed. */
const OPEN_UP_TO = 300;
const KINDS = { added: 'new', deleted: 'deleted', changed: '' };
const STATES = { 'as-left': '', undone: 'undone', later: 'changed after the turn', blocked: 'cannot be undone' };
const COVERS = 'This is everything that changed in the folder during the turn, also by you or another app. Files that .gitignore names, and installed packages, are not included.';

const api = () => window.dram.changes;
const panel = () => document.getElementById('changes-panel');

/** What the panel shows. Null when it is closed. Also tells a late answer that the user moved on. */
let view: { chatId: string; turnId: string | null; isNewest: boolean } | null = null;
let opener: HTMLElement | null = null;

const session = (chatId: string) => state.sessions.find(({ id }) => id === chatId);

function addButton(parent: HTMLElement, text: string, onPress: () => void, tone: 'yes' | 'no' = 'no'): HTMLButtonElement {
    const button = add(parent, 'button', `dialog-choice-button ${tone}`, text) as HTMLButtonElement;
    button.type = 'button';
    button.addEventListener('click', onPress);
    return button;
}

// ---- Opening and closing ---------------------------------------------------

/** Without a turn, the newest one. */
export async function openChanges(chatId: string, turnId: string | null = null): Promise<void> {
    const box = panel();
    if (!box) return;
    const { closeCanvas } = await import('../modules/canvas.js');
    closeCanvas();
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
    const mine = view = { chatId, turnId, isNewest: turnId === null };
    const { picker, body, status } = drawFrame(box);
    status.textContent = message || 'Looking at the changes.';
    try {
        const { turns, problem } = await api().list(chatId);
        if (view !== mine) return;
        const turn = turnId ? turns.find(({ id }) => id === turnId) : turns[0];
        mine.turnId = turnId ?? turn?.id ?? null;
        mine.isNewest = !turn || turn === turns[0];
        if (turns.length > 0) {
            picker.classList.remove('hidden');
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
        drawTurn(body, chatId, changes);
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

/** `onOpen` runs each time it opens, also now when it starts open. */
function addFile(parent: HTMLElement, path: string, about: string, isOpen: boolean, onOpen: (content: HTMLElement) => void) {
    const box = add(parent, 'section', 'changes-file');
    const head = add(box, 'div', 'changes-file-head');
    const toggle = add(head, 'button', 'changes-file-name') as HTMLButtonElement;
    toggle.type = 'button';
    add(toggle, 'span', 'changes-path', path).title = path;
    if (about) add(toggle, 'span', 'changes-about', about);
    const content = add(box, 'div', 'changes-file-body');
    const setOpen = (isNowOpen: boolean) => {
        content.hidden = !isNowOpen;
        toggle.setAttribute('aria-expanded', String(isNowOpen));
        if (isNowOpen) onOpen(content);
    };
    toggle.addEventListener('click', () => setOpen(content.hidden));
    setOpen(isOpen);
    return { head, content };
}

function drawTurn(body: HTMLElement, chatId: string, turn: TurnChanges): void {
    const { id, isMixed, isLate, notCopied, canPutBack } = turn;
    const files = inReadingOrder(turn.files);
    const actions = add(body, 'div', 'changes-actions');
    const undoAll = addButton(actions, 'Undo this turn', () => void askToUndo(chatId, id, null), 'yes');
    undoAll.disabled = !files.some(({ state: now }) => now === 'as-left' || now === 'later');
    if (canPutBack > 0) {
        addButton(actions, `Put back (${filesText(canPutBack)})`, () => void act(chatId, id, () => api().redo(chatId, id), 'put back'))
            .title = 'Takes the last undo back';
    }
    if (isLate) add(body, 'p', 'agents-warning', 'The agent went on after its turn. Your own changes since that turn are in here too.');
    if (isMixed) add(body, 'p', 'agents-warning', 'Another chat worked in this folder at the same time. Its changes are in here too.');
    if (notCopied.length > 0) {
        const more = add(body, 'details', 'changes-hint');
        add(more, 'summary', '', `${notCopied.length} left out, so DRAM does not know what changed there`);
        add(more, 'p', '', 'Other git projects, links to other folders, and files that are very large or locked:');
        add(more, 'pre', 'dialog-choice-detail', notCopied.join('\n'));
    }

    let room = OPEN_UP_TO;
    for (const file of files) {
        const size = (file.added ?? 0) + (file.removed ?? 0);
        const isOpen = file.added !== null && size <= room;
        if (isOpen) room -= size;
        drawFile(body, chatId, id, file, isOpen);
    }
    add(body, 'p', 'changes-hint', COVERS);
}

function drawFile(body: HTMLElement, chatId: string, turnId: string, file: ChangedFile, isOpen: boolean): void {
    const { path, kind, added, removed, state: now, why } = file;
    const count = added === null ? 'not text' : `+${added} -${removed}`;
    let isLoaded = false;
    const { head } = addFile(body, path, [KINDS[kind], count, STATES[now]].filter(Boolean).join(', '), isOpen, (content) => {
        if (isLoaded) return;
        isLoaded = true;
        content.textContent = 'Reading the lines.';
        api().lines(chatId, turnId, path).then((lines) => showLines(content, path, lines), (err) => {
            isLoaded = false;
            content.textContent = plainError(err);
        });
    });
    if (why) head.title = why;
    if (now === 'as-left' || now === 'later') {
        addButton(head, 'Undo', () => void askToUndo(chatId, turnId, [path])).setAttribute('aria-label', `Undo ${path}`);
    }
}

// ---- Undoing ---------------------------------------------------------------

const isShown = (chatId: string, turnId: string) => view?.chatId === chatId && view.turnId === turnId;

async function act(chatId: string, turnId: string, change: () => Promise<UndoResult>, verb: string): Promise<void> {
    const buttons = panel()?.querySelectorAll<HTMLButtonElement>('.changes-body button') ?? [];
    for (const button of buttons) button.disabled = true;
    const message = await change().then((result) => resultText(result, verb), plainError);
    // The user may have gone to another turn. The result counts all the same, and opening this one again shows it.
    if (isShown(chatId, turnId)) await load(chatId, turnId, message);
    panel()?.focus();
}

async function askToUndo(chatId: string, turnId: string, paths: string[] | null): Promise<void> {
    let files: ChangedFile[];
    try {
        // The files may have changed since the panel was drawn.
        files = inReadingOrder((await api().show(chatId, turnId)).files).filter(({ path }) => !paths || paths.includes(path));
    } catch (err) {
        if (isShown(chatId, turnId)) await load(chatId, turnId, plainError(err));
        return;
    }
    if (!isShown(chatId, turnId)) return;
    const ready = files.filter(({ state: now }) => now === 'as-left');
    const later = files.filter(({ state: now }) => now === 'later');
    if (ready.length + later.length === 0) return load(chatId, turnId, 'There is nothing left to undo here.');

    const answer = await showChoiceDialog({
        title: paths ? `Undo the change to ${paths[0]}?` : 'Undo this turn?',
        message: [
            ready.length ? `${filesText(ready.length)} will be as before the turn.` : '',
            later.length ? `${filesText(later.length)} changed after the turn, perhaps by you. Those changes are lost if you undo ${later.length === 1 ? 'it' : 'them'} too.` : '',
            'DRAM keeps a copy, so you can put everything back.'
        ].filter(Boolean).join('\n'),
        detail: [undoPlan(ready), later.length ? `Changed after the turn:\n${undoPlan(later)}` : ''].filter(Boolean).join('\n\n'),
        choices: [
            { id: 'no', label: 'Cancel', tone: 'no', lasting: false },
            ...(later.length ? [{ id: 'all', label: 'Undo, and lose the later changes', tone: 'no' as const, lasting: false }] : []),
            ...(ready.length ? [{ id: 'ready', label: later.length ? 'Undo, but leave those as they are' : 'Undo', tone: 'yes' as const, lasting: false }] : [])
        ]
    });
    if (answer !== 'all' && answer !== 'ready') return;
    const overwrite = answer === 'all' ? Object.fromEntries(later.map(({ path, seen }) => [path, seen])) : {};
    const wanted = answer === 'all' ? [...ready, ...later] : ready;
    await act(chatId, turnId, () => api().undo(chatId, turnId, wanted.map(({ path }) => path), overwrite), 'undone');
}

// ---- Following the chat ----------------------------------------------------

function followChat(): void {
    if (!view || view.chatId === state.currentSessionId) return;
    if (engineOf(state.currentSessionId)?.usesFolder) void load(state.currentSessionId, null);
    else closeChanges({ giveFocusBack: false });
}

export function initChangesPanel(): void {
    window.addEventListener('dram:canvas:opened', () => closeChanges({ giveFocusBack: false }));
    window.addEventListener('dram:session:changed', followChat);
    window.addEventListener(CHANGES_EVENT, (event: any) => {
        // Never take a turn away that the user looks back at, or a note that is not finished.
        if (view?.chatId !== event.detail.chatId || !view.isNewest || panel()?.querySelector('.changes-note')) return;
        void load(view.chatId, null);
    });
    panel()?.addEventListener('keydown', (event) => { if (event.key === 'Escape') closeChanges(); });
}
