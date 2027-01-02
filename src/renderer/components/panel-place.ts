/**
 * The place beside the chat where a panel of the user is shown, and where DRAM asks about its powers.
 *
 * Invariants:
 * - The question is drawn by DRAM, never by the panel, and a panel that waits for an answer is not loaded at all.
 * - What is on screen is always the content that main said is there now, or the last good one.
 */
import type { PanelSummary } from '../../shared/types/panels.js';
import { plainError } from '../modules/agent-text.js';
import { findOwnPanel, initOwnPanels, OWN_PANELS_EVENT, ownPanelsNow } from '../modules/own-panels.js';
import { closeOtherPanels, registerSidePanels } from '../modules/side-panels.js';
import { addButtons } from './dialog-choice.js';
import { showToast } from './dialog-toast.js';
import { add } from './dialog-utils.js';

/** `full` has the powers it asks for, or needs none. `bare` was opened without them. */
type Mode = 'full' | 'bare' | 'question' | 'broken';
interface View {
    id: string;
    version: string | null;
    mode: Mode;
    run: string | null;
}

let view: View | null = null;
let opener: HTMLElement | null = null;

/** The panel that was open when DRAM closed. */
const OPEN_KEY = 'interface.openPanel';

const place = () => document.getElementById('panel-place');
export const commandOf = (id: string) => `panel-${id}`;
export const openedPanel = (): string | null => view?.id ?? null;

/** What to show now. A yes that is gone asks again, and so does other content. */
export function modeFor({ version, isAllowed }: Pick<PanelSummary, 'version' | 'isAllowed'>, shown: Pick<View, 'version' | 'mode'> | null): Mode {
    if (!version) return 'broken';
    if (isAllowed) return 'full';
    return shown?.mode === 'bare' && shown.version === version ? 'bare' : 'question';
}

export function questionFor({ name, wasAllowed, powers, remark }: Pick<PanelSummary, 'name' | 'wasAllowed' | 'powers' | 'remark'>) {
    return {
        title: wasAllowed ? `“${name}” changed. Allow it again?` : `Allow “${name}”?`,
        message: 'This panel is code that DRAM has not checked. It asks to:',
        powers: powers.map(({ text }) => text),
        remark,
        note: 'Your answer is for its files as they are now. When they change, DRAM asks again. You can take it back in Settings, Panels.'
    };
}

function leaveRun(): void {
    if (view?.run) window.dram.panels.close(view.run).catch(() => undefined);
}

function addHeaderButton(header: HTMLElement, text: string, label: string, onPress: () => void): void {
    const button = add(header, 'button', 'canvas-header-btn', text) as HTMLButtonElement;
    button.type = 'button';
    button.title = label;
    button.setAttribute('aria-label', label);
    button.addEventListener('click', onPress);
}

/** What the user must know about the panel that is on screen. */
export function statusOf({ mistake }: Pick<PanelSummary, 'mistake'>, mode: Mode): string {
    if (mode === 'broken') return '';
    return [
        mistake ? `Its files have a mistake, so the last good ones stay. ${mistake}` : '',
        mode === 'bare' ? 'This panel runs without the powers it asks for. Press ↻ to be asked again.' : ''
    ].filter(Boolean).join(' ');
}

/** `view` is set already. */
function drawFrame(box: HTMLElement, panel: PanelSummary): HTMLElement {
    const { id, name } = panel;
    const hadFocus = box.contains(document.activeElement);
    box.replaceChildren();
    // What had the focus is gone, and the keyboard must not start again at the top of DRAM.
    if (hadFocus) box.focus();
    box.setAttribute('aria-label', name);
    const header = add(box, 'div', 'canvas-panel-header');
    add(header, 'h2', 'canvas-panel-title', name);
    const buttons = add(header, 'div', 'canvas-panel-controls');
    addHeaderButton(buttons, '↻', `Load ${name} again`, () => { void show(id, true); });
    addHeaderButton(buttons, '×', `Close ${name}`, () => closeOwnPanel());
    const status = add(box, 'p', 'panel-status');
    status.setAttribute('role', 'status');
    status.textContent = statusOf(panel, view!.mode);
    return add(box, 'div', 'panel-body');
}

const say = (text: string) => {
    const status = place()?.querySelector('.panel-status');
    if (status) status.textContent = text;
};

function drawQuestion(body: HTMLElement, panel: PanelSummary): void {
    const { title, message, powers, remark, note } = questionFor(panel);
    const card = add(body, 'div', 'panel-question');
    add(card, 'h3', 'dialog-choice-title', title);
    add(card, 'p', 'dialog-choice-message', message);
    const list = add(card, 'ul', 'panel-powers');
    for (const power of powers) add(list, 'li', '', power);
    if (remark) add(card, 'p', 'agents-warning', remark);
    add(card, 'p', 'changes-hint', note);
    addButtons(card, [
        { id: 'bare', label: 'Open without these', tone: 'no', lasting: false },
        { id: 'allow', label: 'Allow', tone: 'yes', lasting: false }
    ], (answer) => {
        if (answer === 'bare') return void load(panel, 'bare');
        // Main tells the page that the panel is allowed now, and that opens it.
        window.dram.panels.allow(panel.id, panel.version!).catch((err) => say(plainError(err)));
    });
}

function drawBroken(body: HTMLElement, { id, mistake }: PanelSummary): void {
    const card = add(body, 'div', 'panel-question');
    add(card, 'h3', 'dialog-choice-title', 'This panel cannot be shown');
    add(card, 'p', 'dialog-choice-message', mistake ?? 'DRAM could not read its files.');
    add(card, 'p', 'changes-hint', 'Put that right and save. DRAM then shows the panel by itself.');
    addButtons(card, [{ id: 'folder', label: 'Open its folder', tone: 'no', lasting: false }], () => {
        window.dram.panels.openFolder(id).catch((err) => say(plainError(err)));
    });
}

async function load(panel: PanelSummary, mode: 'full' | 'bare'): Promise<void> {
    const box = place();
    if (!box) return;
    leaveRun();
    const mine: View = view = { id: panel.id, version: panel.version, mode, run: null };
    const body = drawFrame(box, panel);
    try {
        const { run, url, partition } = await window.dram.panels.open(panel.id, panel.version!, mode === 'bare');
        if (view !== mine) return void window.dram.panels.close(run).catch(() => undefined);
        mine.run = run;
        const page = document.createElement('webview');
        page.className = 'panel-page';
        page.setAttribute('partition', partition);
        page.setAttribute('src', url);
        page.setAttribute('aria-label', panel.name);
        page.addEventListener('render-process-gone', () => { if (view === mine) say('This panel stopped. Press ↻ to load it again.'); });
        body.append(page);
    } catch (err) {
        if (view === mine) say(plainError(err));
    }
}

/** `asksAgain` forgets that it was opened without its powers. */
async function show(id: string, asksAgain = false): Promise<void> {
    const panel = findOwnPanel(id);
    const box = place();
    if (!panel || !box) return;
    const mode = modeFor(panel, view?.id === id && !asksAgain ? view : null);
    if (mode === 'full' || mode === 'bare') return load(panel, mode);
    leaveRun();
    view = { id, version: panel.version, mode, run: null };
    const body = drawFrame(box, panel);
    if (mode === 'question') drawQuestion(body, panel);
    else drawBroken(body, panel);
}

const remember = (id: string | null) => {
    window.dram.storage.set(OPEN_KEY, id).catch((err) => console.error('[Panels] Could not save which one is open:', err));
};

export async function openOwnPanel(id: string, { takesFocus = true } = {}): Promise<void> {
    const box = place();
    if (!box) return;
    closeOtherPanels(commandOf(id));
    if (!view) opener = document.activeElement as HTMLElement | null;
    box.classList.remove('collapsed');
    remember(id);
    await show(id);
    if (takesFocus) box.focus();
}

export function closeOwnPanel({ giveFocusBack = true } = {}): void {
    if (!view) return;
    leaveRun();
    view = null;
    remember(null);
    const box = place();
    box?.classList.add('collapsed');
    box?.replaceChildren();
    if (giveFocusBack && opener?.isConnected) opener.focus();
    opener = null;
}

/** After its files, or the user's answer, changed. */
function follow(): void {
    if (!view) return;
    const panel = findOwnPanel(view.id);
    if (!panel) {
        closeOwnPanel();
        showToast({ message: 'The panel that was open is not there any more.', type: 'info' });
        return;
    }
    if (panel.version !== view.version || modeFor(panel, view) !== view.mode) return void show(panel.id);
    if (view.mode === 'broken') return void show(panel.id);
    say(statusOf(panel, view.mode));
}

/** Call when the chats are there, because a panel can ask for one. One that is not there now is left alone, as in safe mode. */
export async function reopenOwnPanel(): Promise<void> {
    const last = await window.dram.storage.get(OPEN_KEY);
    if (typeof last === 'string' && !view && findOwnPanel(last)) await openOwnPanel(last, { takesFocus: false });
}

export async function initPanelPlace(): Promise<void> {
    registerSidePanels('own', () => (ownPanelsNow()?.panels ?? []).map(({ id, name, about }) => ({
        id: commandOf(id),
        title: `Show or hide ${name}`,
        group: 'Panels',
        words: `panel ${about ?? ''}`,
        isOpen: () => view?.id === id,
        open: () => openOwnPanel(id),
        close: (isReplaced) => closeOwnPanel({ giveFocusBack: !isReplaced })
    })));
    document.addEventListener(OWN_PANELS_EVENT, follow);
    place()?.addEventListener('keydown', (event) => { if (event.key === 'Escape') closeOwnPanel(); });
    await initOwnPanels(() => place()?.querySelector<HTMLElement>('.canvas-panel-controls button:last-child')?.focus());
}
