/**
 * Puts the look that main made on the page. The page itself never reads a theme or its colours.
 *
 * The new sheet comes after the old one, which stays until the new one is there, so nothing flashes.
 */
import type { ThemeOverview } from '../../shared/types/themes.js';
import { showToast } from '../components/dialog-toast.js';
import { showThemeBar } from '../components/theme-bar.js';

let shown = '';
let note: string | null = null;
let last: ThemeOverview | null = null;

/** What main said last, or null before its first answer. */
export const themesNow = (): ThemeOverview | null => last;

function showSheet(version: string): void {
    if (version === shown) return;
    shown = version;
    const link = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: `dram://app/theme.css?v=${version}`, className: 'theme-sheet' });
    link.addEventListener('load', () => {
        for (const sheet of document.querySelectorAll('.theme-sheet')) {
            if (sheet === link) return;
            sheet.remove();
        }
    });
    link.addEventListener('error', () => link.remove());
    document.head.append(link);
}

export function showLook(overview: ThemeOverview): void {
    last = overview;
    showSheet(overview.version);
    showThemeBar(overview);
    // Told once, when it happens. Settings keeps showing it.
    if (overview.note && overview.note !== note) showToast({ id: 'theme-note', message: overview.note, type: 'warning', duration: 10_000 });
    note = overview.note;
}

export function initTheme(): void {
    window.dram.themes.onChanged(showLook);
    // A file may have got a mistake while DRAM was closed.
    window.dram.themes.list().then(showLook).catch((err) => console.error('The themes cannot be read:', err));
}
