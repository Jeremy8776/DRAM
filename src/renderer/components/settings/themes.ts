/** Settings: the list of themes. DRAM's own and the user's are shown in the same way. */
import type { ThemeOverview, ThemeSummary } from '../../../shared/types/themes.js';
import { plainError } from '../../modules/agent-text.js';
import { renderActionButton, renderSection } from '../../modules/ui-components.js';
import { showToast } from '../dialog-toast.js';
import { add } from '../dialog-utils.js';
import { addListRow, addRowButton } from './rows.js';

const LIST = 'theme-list';
const MAX_REMARKS = 2;

export const renderThemes = () => renderSection({
    title: 'Look',
    subtitle: 'A theme is a plain file with colours and fonts. Copy one, change the file, and DRAM follows each time you save.',
    content: `
        <div id="${LIST}" class="worktree-list"></div>
        ${renderActionButton({ id: 'btn-theme-folder', label: 'Your themes', description: '<span id="theme-folder">Not known yet</span>', actionLabel: 'Open the folder' })}
        ${renderActionButton({ id: 'btn-theme-reset', label: 'DRAM’s own look', description: 'Goes back to how DRAM came. Your files stay.', actionLabel: 'Reset' })}
    `
});

/** What the list says about a theme, one line each. */
export function themeLines({ id, author, isOwn, mistake, remarks }: ThemeSummary, { chosen, trying }: Pick<ThemeOverview, 'chosen' | 'trying'>): string[] {
    const state = trying === id ? 'You are trying it' : chosen === id ? 'In use' : '';
    const from = isOwn ? 'Your own' : 'Comes with DRAM';
    const more = remarks.length - MAX_REMARKS;
    return [
        [state, from, author ? `By ${author}` : ''].filter(Boolean).join(' · '),
        ...(mistake ? [`Cannot be used: ${mistake}`] : remarks.slice(0, MAX_REMARKS)),
        ...(!mistake && more > 0 ? [`${more} more like this.`] : [])
    ];
}

function addSwatch(row: HTMLElement, colors: string[]): void {
    const swatch = document.createElement('span');
    swatch.className = 'theme-swatch';
    swatch.setAttribute('aria-hidden', 'true');
    for (const color of colors) add(swatch, 'span', '').style.background = color;
    row.prepend(swatch);
}

function addRow(list: HTMLElement, theme: ThemeSummary, overview: ThemeOverview): void {
    const { id, name, isOwn, mistake, swatch } = theme;
    const { themes } = window.dram;
    const row = addListRow(list, name, themeLines(theme, overview));
    row.classList.add('theme-row');
    if (swatch.length) addSwatch(row, swatch);
    if (!mistake) {
        if (overview.trying !== id && (overview.chosen !== id || overview.trying !== null)) addRowButton(row, 'Try', name, () => themes.try(id));
        if (overview.chosen !== id) addRowButton(row, 'Use', name, () => themes.choose(id));
        if (overview.readsFolder) addRowButton(row, 'Copy and change', name, () => themes.copy(id));
    }
    if (isOwn) addRowButton(row, 'Open the file', name, () => themes.openFile(id));
}

let drawn = '';
/** The button that was pressed last. It is gone when the list is drawn again. */
let pressed: string | null = null;

function draw(overview: ThemeOverview): void {
    const box = document.getElementById(LIST);
    if (!box) return;
    const now = JSON.stringify(overview);
    // The same again would take away the button that the user is about to press.
    if (now === drawn && box.hasChildNodes()) return;
    drawn = now;
    const folder = document.getElementById('theme-folder');
    if (folder) folder.textContent = overview.folder;
    box.replaceChildren();
    if (overview.note) add(box, 'p', 'saved-chat-about', overview.note).setAttribute('role', 'alert');
    const list = add(box, 'ul', 'saved-chats-list');
    for (const theme of overview.themes) addRow(list, theme, overview);
    if (!pressed) return;
    // Someone who uses the keyboard stays at the same theme, also when its button went away.
    const buttons = [...list.querySelectorAll('button')];
    const about = pressed.slice(pressed.indexOf(':'));
    (buttons.find((button) => button.getAttribute('aria-label') === pressed) ?? buttons.find((button) => button.getAttribute('aria-label')?.endsWith(about)))?.focus();
    pressed = null;
}

async function showThemes(): Promise<void> {
    try {
        draw(await window.dram.themes.list());
    } catch (err) {
        drawn = '';
        const box = document.getElementById(LIST);
        if (box) box.textContent = plainError(err);
    }
}

export function setupThemes(on: (target: any, event: string, handler: (event: any) => void) => void): void {
    const press = (id: string, run: () => Promise<void>) => on(document.getElementById(id), 'click', () => {
        run().catch((err) => { showToast({ message: plainError(err), type: 'error' }); });
    });
    on(document.getElementById(LIST), 'click', (event) => { pressed = event.target.closest('button')?.getAttribute('aria-label') ?? null; });
    press('btn-theme-folder', () => window.dram.themes.openFolder());
    press('btn-theme-reset', async () => {
        await window.dram.themes.reset();
        showToast({ message: 'DRAM has its own look again.', type: 'success' });
    });
    on(document, 'settingsTabChanged', (event) => { if (event.detail?.tab === 'hardware') void showThemes(); });
    window.dram.themes.onChanged(draw);
}
