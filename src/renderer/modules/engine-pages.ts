/**
 * Settings pages that are about the engine itself show only while the engine for new chats has them, because
 * that one answers them. An element names its pages in `data-engine-page`, and one match is enough.
 */
import type { ChatEngine, EnginePage } from '../../shared/types/chat.js';
import { engineOf, getEngines } from './chat-engines.js';
import { state } from './state.js';

/** True while DRAM does not know the engine yet, so that nothing disappears and comes back. */
export function hasPage(engine: Pick<ChatEngine, 'pages'> | undefined, names: string): boolean {
    return !engine || names.split(' ').some((name) => engine.pages.includes(name as EnginePage));
}

/** The user has not chosen an agent yet, so nobody answers these pages. */
export const NO_ENGINE = { name: '', pages: [] };

/** Empty when nothing is hidden. */
export function pagesNote(engine: Pick<ChatEngine, 'name' | 'pages'> | undefined, all: string[]): string {
    if (engine === NO_ENGINE) return 'Some pages are hidden until you choose an agent for new chats.';
    return all.every((name) => hasPage(engine, name)) ? '' : `Some pages are hidden, because new chats use ${engine!.name}, which has no such settings.`;
}

function show(): void {
    // A chat that does not exist has the engine for new chats.
    const engine = getEngines().length > 0 ? engineOf('') ?? NO_ENGINE : undefined;
    const root = document.querySelector('.settings-shell');
    if (root) {
        const items = [...root.querySelectorAll<HTMLElement>('[data-engine-page]')];
        for (const item of items) item.hidden = !hasPage(engine, item.dataset.enginePage!);
        const note = document.getElementById('engine-pages-note');
        if (note) note.textContent = pagesNote(engine, items.map((item) => item.dataset.enginePage!));
        if (root.querySelector('.dashboard-nav-item.active[hidden]')) root.querySelector<HTMLElement>('.dashboard-nav-item[data-tab="tab-workspace"]')?.click();
    }
    const name = document.getElementById('gateway-name');
    if (name) name.textContent = engineOf(state.currentSessionId)?.name ?? 'Agent';
}

export function setupEnginePages(on: (target: any, event: string, handler: (event: any) => void) => void): void {
    on(window, 'dram:chat:changed', show);
    on(window, 'dram:session:changed', show);
    show();
}
