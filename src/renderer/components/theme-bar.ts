/** A small bar while a theme is tried. It is on every page of DRAM, so the user can look around, and always go back. */
import type { ThemeOverview } from '../../shared/types/themes.js';
import { plainError } from '../modules/agent-text.js';
import { showToast } from './dialog-toast.js';
import { add } from './dialog-utils.js';

let bar: HTMLElement | null = null;
let on: string | null = null;

function addButton(text: string, style: string, run: () => Promise<void>): void {
    const button = add(bar!, 'button', `dialog-choice-button ${style}`, text) as HTMLButtonElement;
    button.type = 'button';
    button.addEventListener('click', () => { run().catch((err) => { showToast({ message: plainError(err), type: 'error' }); }); });
}

export function showThemeBar({ trying, themes }: Pick<ThemeOverview, 'trying' | 'themes'>): void {
    if (trying === on) return;
    on = trying;
    bar?.remove();
    bar = null;
    if (trying === null) return;
    bar = document.createElement('div');
    bar.className = 'theme-bar';
    bar.setAttribute('role', 'status');
    add(bar, 'span', '', `You are trying ${themes.find(({ id }) => id === trying)?.name ?? trying}.`);
    addButton('Keep it', 'yes', () => window.dram.themes.choose(trying));
    addButton('Go back', 'no', () => window.dram.themes.try(null));
    document.body.append(bar);
}
