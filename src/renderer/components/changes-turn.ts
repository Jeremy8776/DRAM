/**
 * One turn, or all turns of a chat as one change, in the Changes panel: its files, what the user has looked at, and
 * undoing all, one file or one part.
 *
 * Invariants:
 * - A whole file is never undone without a question that names it. A part is on screen, and the same button puts it
 *   back, so there DRAM does not ask.
 * - A file that changed after the turn is overwritten only when the user chose that, for the content that DRAM
 *   looked at just before it asked.
 * - Everything is written as plain text, never as HTML, because it comes from files and agents.
 */
import { inReadingOrder } from '../../shared/changed-files.js';
import { ALL_TURNS } from '../../shared/types/changes.js';
import type { ChangedFile, FileLines, TurnChanges, UndoResult } from '../../shared/types/changes.js';
import { plainError } from '../modules/agent-text.js';
import { filesText, keptText, resultText, turnWords, undoPlan } from '../modules/changes-text.js';
import { addButton } from './agent-details.js';
import { addFileToRead } from './changes-file.js';
import { showChoiceDialog } from './dialog-choice.js';
import { add } from './dialog-utils.js';
import { hasOpenNote } from './note-form.js';

/** More lines than this, and the files start closed. */
export const OPEN_UP_TO = 300;
const KINDS = { added: 'new', deleted: 'deleted', changed: '' };
const COVERS = 'This is everything that changed in the folder during the turn, also by you or another app. Files that .gitignore names, and installed packages, are not included.';
const COVERS_ALL = 'This is how the files differ between the start of the first turn and the end of the last one. What you changed in them between two turns is in here too.';

const api = () => window.dram.changes;
const canUndo = ({ state }: ChangedFile) => state === 'as-left' || state === 'partly' || state === 'later';

export interface TurnView {
    chatId: string;
    turnId: string;
    body: HTMLElement;
    /** Something went wrong, or there is a result to tell. */
    say(message: string): void;
    /** Reads and draws the turn again. */
    reload(message: string): Promise<void>;
    isShown(): boolean;
}

export function drawTurn(view: TurnView, turn: TurnChanges): void {
    const { body, turnId } = view;
    const files = inReadingOrder(turn.files);
    const words = turnWords(turnId);
    const actions = add(body, 'div', 'changes-actions');
    const drawActions = (now: TurnChanges) => {
        actions.replaceChildren();
        addButton(actions, words.undo, 'yes', () => askToUndo(view, null)).disabled = !now.files.some(canUndo);
        if (now.canPutBack > 0) {
            addButton(actions, `Put back (${filesText(now.canPutBack)})`, 'no', () => act(view, () => api().redo(view.chatId, turnId), 'put back'))
                .title = 'Takes the last undo back';
        }
    };
    drawActions(turn);
    if (turn.isCut) add(body, 'p', 'agents-warning', 'DRAM closed during this turn, so it ends where DRAM started again. Your own changes until then are in here too.');
    else if (turn.isLate) add(body, 'p', 'agents-warning', 'The agent went on after its turn. Your own changes since that turn are in here too.');
    if (turn.isMixed) add(body, 'p', 'agents-warning', 'Another chat worked in this folder at the same time. Its changes are in here too.');
    if (turn.notCopied.length > 0) {
        const more = add(body, 'details', 'changes-hint');
        add(more, 'summary', '', `${turn.notCopied.length} left out, so DRAM does not know what changed there`);
        add(more, 'p', '', 'Other git projects, links to other folders, and files that are very large or locked:');
        add(more, 'pre', 'dialog-choice-detail', turn.notCopied.join('\n'));
    }
    if (files.length === 0) {
        add(body, 'p', 'changes-hint', 'The files are as they were at the start.');
        return;
    }

    const count = add(body, 'p', 'changes-hint changes-kept-count');
    const kept = new Set(files.filter(({ isKept }) => isKept).map(({ path }) => path));
    const onKept = (path: string, isKept: boolean) => {
        if (isKept) kept.add(path); else kept.delete(path);
        count.textContent = keptText(kept.size, files.length);
    };
    count.textContent = keptText(kept.size, files.length);

    let room = OPEN_UP_TO;
    for (const file of files) {
        const size = (file.added ?? 0) + (file.removed ?? 0);
        const isOpen = !file.isKept && file.added !== null && size <= room;
        if (isOpen) room -= size;
        drawFile({ ...view, drawActions, onKept }, add(body, 'div', 'changes-file-place'), file, isOpen);
    }
    add(body, 'p', 'changes-hint', turnId === ALL_TURNS ? COVERS_ALL : COVERS);
}

interface FileView extends TurnView {
    drawActions(turn: TurnChanges): void;
    onKept(path: string, isKept: boolean): void;
}

/** `place` keeps its spot, so that one file can be drawn again while the user reads on. */
function drawFile(view: FileView, place: HTMLElement, file: ChangedFile, isOpen: boolean, known?: FileLines): void {
    const { chatId, turnId } = view;
    const { path, kind, added, removed, state: now, why, isKept = false } = file;
    const size = added === null ? 'not text' : `+${added} -${removed}`;
    const about = [KINDS[kind], size, turnWords(turnId).states[now]].filter(Boolean).join(', ');
    place.replaceChildren();
    const { head, setOpen } = addFileToRead(place, path, about, isOpen, () => known ?? api().lines(chatId, turnId, path), {
        canNote: true, onPart: (part, isBack, seen) => void movePart(view, place, path, part, isBack, seen)
    });
    if (why) head.title = why;
    const label = add(head, 'label', 'changes-kept');
    const box = add(label, 'input', '') as HTMLInputElement;
    box.type = 'checkbox';
    box.checked = isKept;
    box.setAttribute('aria-label', `I looked at ${path}`);
    add(label, 'span', '', 'Looked at');
    box.addEventListener('change', () => {
        const isNow = box.checked;
        setOpen(!isNow);
        view.onKept(path, isNow);
        api().keep(chatId, turnId, [path], isNow).catch((err) => {
            box.checked = !isNow;
            view.onKept(path, !isNow);
            if (view.isShown()) view.say(plainError(err));
        });
    });
    if (canUndo(file)) addButton(head, 'Undo', 'no', () => askToUndo(view, path)).setAttribute('aria-label', `Undo ${path}`);
}

// ---- Undoing ---------------------------------------------------------------

/** Two undos at once would get in each other's way. */
function lock(body: HTMLElement): () => void {
    const free = [...body.querySelectorAll<HTMLButtonElement | HTMLInputElement>('button, input')].filter((each) => !each.disabled);
    for (const each of free) each.disabled = true;
    return () => { for (const each of free) each.disabled = false; };
}

async function act(view: TurnView, change: () => Promise<UndoResult>, verb: string): Promise<void> {
    lock(view.body);
    // The user may have gone to another turn. The result counts all the same, and opening this one again shows it.
    await view.reload(await change().then((result) => resultText(result, verb), plainError));
}

/** Draws only this file again, so that the user stays where they read. */
async function movePart(view: FileView, place: HTMLElement, path: string, part: number, isBack: boolean, seen: string): Promise<void> {
    const { chatId, turnId } = view;
    if (hasOpenNote(place)) return view.say('Add or cancel your note on this file first.');
    const unlock = lock(view.body);
    try {
        const { left } = await api().movePart(chatId, turnId, path, part, isBack, seen);
        const [turn, lines] = await Promise.all([api().show(chatId, turnId), api().lines(chatId, turnId, path)]);
        if (!view.isShown()) return;
        const file = turn.files.find((each) => each.path === path);
        const bar = () => place.querySelector<HTMLElement>(`.changes-part[data-part="${part}"]`);
        const top = bar()?.getBoundingClientRect().top ?? 0;
        view.say(left.length ? `Left as it is: ${path}. ${left[0].why}` : `The part is ${isBack ? 'put back' : 'undone'}.`);
        view.drawActions(turn);
        if (!file) return void await view.reload('');
        drawFile(view, place, file, true, lines);
        const now = bar();
        if (now) view.body.scrollTop += now.getBoundingClientRect().top - top;
        now?.querySelector('button')?.focus({ preventScroll: true });
    } catch (err) {
        if (view.isShown()) view.say(plainError(err));
    } finally {
        unlock();
    }
}

/** Without a path, everything. */
async function askToUndo(view: TurnView, path: string | null): Promise<void> {
    const { chatId, turnId } = view;
    const words = turnWords(turnId);
    let files: ChangedFile[];
    try {
        // The files may have changed since the panel was drawn.
        files = inReadingOrder((await api().show(chatId, turnId)).files).filter((file) => path === null || file.path === path);
    } catch (err) {
        return view.reload(plainError(err));
    }
    if (!view.isShown()) return;
    const ready = files.filter(({ state: now }) => now === 'as-left' || now === 'partly');
    const later = files.filter(({ state: now }) => now === 'later');
    if (ready.length + later.length === 0) return view.reload('There is nothing left to undo here.');

    const answer = await showChoiceDialog({
        title: path === null ? `${words.undo}?` : `Undo the change to ${path}?`,
        message: [
            ready.length ? `${filesText(ready.length)} will be as before ${words.start}.` : '',
            later.length ? `${filesText(later.length)} ${words.states.later}, perhaps by you. Those changes are lost if you undo ${later.length === 1 ? 'it' : 'them'} too.` : '',
            'DRAM keeps a copy, so you can put everything back.'
        ].filter(Boolean).join('\n'),
        detail: [undoPlan(ready), later.length ? `${words.states.later[0].toUpperCase()}${words.states.later.slice(1)}:\n${undoPlan(later)}` : ''].filter(Boolean).join('\n\n'),
        choices: [
            { id: 'no', label: 'Cancel', tone: 'no', lasting: false },
            ...(later.length ? [{ id: 'all', label: 'Undo, and lose the later changes', tone: 'no' as const, lasting: false }] : []),
            ...(ready.length ? [{ id: 'ready', label: later.length ? 'Undo, but leave those as they are' : 'Undo', tone: 'yes' as const, lasting: false }] : [])
        ]
    });
    if (answer !== 'all' && answer !== 'ready') return;
    const wanted = answer === 'all' ? [...ready, ...later] : ready;
    const overwrite = Object.fromEntries(wanted.flatMap(({ path: name, seen }) => (seen === undefined ? [] : [[name, seen]])));
    await act(view, () => api().undo(chatId, turnId, wanted.map((file) => file.path), overwrite), 'undone');
}
