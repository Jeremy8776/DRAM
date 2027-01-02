/**
 * Puts the user's own shortcuts and layout to work, and follows their files.
 *
 * Invariant: what the user does on screen, such as dragging an edge, shows at once. Older news from main never takes it
 * back, and when it cannot be saved it holds until DRAM closes or the file is put right.
 */
import { LAYOUT_PARTS, layoutChange, NORMAL_LAYOUT } from '../../shared/layout.js';
import type { Layout } from '../../shared/layout.js';
import type { Yours } from '../../shared/types/yours.js';
import { showToast } from '../components/dialog-toast.js';
import { plainError } from './agent-text.js';
import { initShortcuts } from './shortcuts.js';

export const YOURS_EVENT = 'dram:yours:changed';
let now: Yours | null = null;
/** What main said last, or null before its first answer. */
export const yoursNow = (): Yours | null => now;

/** What the user did on screen, and what the file does not have yet. */
let ahead: Partial<Layout> = {};
const saving = new Set<keyof Layout>();
/** The layout that is on screen. */
export const layoutNow = (): Layout => ({ ...NORMAL_LAYOUT, ...now?.layout.value, ...ahead });

function applyLayout(): void {
    const { chatWidth, chatListWidth, panelWidth, canvasWidth, hide } = layoutNow();
    const { style, classList } = document.documentElement;
    // The zoom is main's work, because the window's own buttons follow it.
    style.setProperty('--chat-width', `${chatWidth}px`);
    style.setProperty('--chat-list-width', `${chatListWidth}px`);
    style.setProperty('--panel-width', `${panelWidth ?? 0}px`);
    style.setProperty('--canvas-width', `${canvasWidth ?? 0}px`);
    // Without a width of the user, each panel has the one that suits it.
    classList.toggle('own-panel-width', panelWidth !== null);
    classList.toggle('own-canvas-width', canvasWidth !== null);
    for (const { id, selector } of LAYOUT_PARTS) document.querySelector(selector)?.classList.toggle('hidden-by-user', hide.includes(id));
}

const tellParts = () => { document.dispatchEvent(new CustomEvent(YOURS_EVENT)); };

/** Shows it without saving, for each step of a drag. */
export function showLayout<Name extends keyof Layout>(name: Name, value: Layout[Name]): void {
    ahead = { ...ahead, [name]: value };
    applyLayout();
}

/** Shows it and writes it in the user's file. */
export async function keepLayout<Name extends keyof Layout>(name: Name, value: Layout[Name]): Promise<void> {
    showLayout(name, value);
    tellParts();
    // In safe mode it holds until DRAM closes. While one is being saved, the newest is saved after it.
    if (now?.layout.readsFile === false || saving.has(name)) return;
    saving.add(name);
    try {
        let saved: Layout[Name];
        do {
            saved = layoutNow()[name];
            await window.dram.yours.save('layout', ...layoutChange(name, saved));
        } while (layoutNow()[name] !== saved);
        if (now) now = { ...now, layout: { ...now.layout, value: { ...now.layout.value, [name]: saved } } };
        delete ahead[name];
    } catch (err) {
        showToast({ id: 'layout-not-saved', message: `DRAM could not save this, so it holds until DRAM closes. ${plainError(err)}`, type: 'warning', duration: 10_000 });
    } finally {
        saving.delete(name);
    }
}

/** Told when it happens. Settings keeps showing it. */
function tell({ mistake, file }: Yours[keyof Yours], before: string | null): void {
    if (mistake && mistake !== before) showToast({ id: `mistake-${file}`, message: `${file} has a mistake, so nothing changed. ${mistake}`, type: 'warning', duration: 10_000 });
}

export async function initYours(): Promise<void> {
    initShortcuts(() => now?.shortcuts.value ?? {});
    window.dram.yours.onChanged((name, state) => {
        if (!now) return;
        tell(state, now[name].mistake);
        now = { ...now, [name]: state };
        // The file is right, so it counts again, except for what is on its way to it.
        if (name === 'layout' && !state.mistake) ahead = Object.fromEntries(Object.entries(ahead).filter(([each]) => saving.has(each as keyof Layout)));
        applyLayout();
        tellParts();
    });
    try {
        now = await window.dram.yours.get();
        for (const state of Object.values(now)) tell(state, null);
        applyLayout();
    } catch (err) {
        console.error('Your own shortcuts and layout cannot be read:', err);
    }
}
