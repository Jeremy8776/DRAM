/** Puts the user's own shortcuts and layout to work, and follows their files. */
import { LAYOUT_PARTS } from '../../shared/layout.js';
import type { Layout } from '../../shared/layout.js';
import type { Yours } from '../../shared/types/yours.js';
import { showToast } from '../components/dialog-toast.js';
import { initShortcuts } from './shortcuts.js';

export const YOURS_EVENT = 'dram:yours:changed';
let now: Yours | null = null;
/** What main said last, or null before its first answer. */
export const yoursNow = (): Yours | null => now;

function applyLayout({ chatWidth, hide }: Layout): void {
    // The zoom is main's work, because the window's own buttons follow it.
    document.documentElement.style.setProperty('--chat-width', `${chatWidth}px`);
    for (const { id, selector } of LAYOUT_PARTS) document.querySelector(selector)?.classList.toggle('hidden-by-user', hide.includes(id));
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
        applyLayout(now.layout.value);
        document.dispatchEvent(new CustomEvent(YOURS_EVENT));
    });
    try {
        now = await window.dram.yours.get();
        for (const state of Object.values(now)) tell(state, null);
        applyLayout(now.layout.value);
    } catch (err) {
        console.error('Your own shortcuts and layout cannot be read:', err);
    }
}
