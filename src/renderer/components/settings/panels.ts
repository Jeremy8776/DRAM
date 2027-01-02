/** Settings: the panels that the user added, what each one may do, and taking that back. */
import type { PanelSummary } from '../../../shared/types/panels.js';
import { plainError } from '../../modules/agent-text.js';
import { OWN_PANELS_EVENT, ownPanelsNow, takeOverview } from '../../modules/own-panels.js';
import { showChat } from '../../modules/side-panels.js';
import { renderActionButton, renderSection } from '../../modules/ui-components.js';
import { showToast } from '../dialog-toast.js';
import { add } from '../dialog-utils.js';
import { showConfirmDialog } from '../dialog.js';
import { openOwnPanel } from '../panel-place.js';
import { addListRow, addRowButton } from './rows.js';

const LIST = 'panel-list';

export const renderPanelsTab = () => `
    <div id="tab-panels" class="settings-tab-content hidden">
        ${renderSection({
        title: 'Panels',
        subtitle: 'Small pages of your own beside the chat. A panel can show only its own content. When it needs more, it says so, and DRAM asks you first.',
        content: `
            ${renderActionButton({ id: 'btn-panel-folder', label: 'Your panels', description: '<span id="panel-folder">Not known yet</span>', actionLabel: 'Open the folder' })}
            ${renderActionButton({ id: 'btn-panel-new', label: 'New panel', description: 'Makes a small example that you, or your agent, can change.', actionLabel: 'Make one' })}
            <div id="${LIST}" class="worktree-list"></div>
        `
    })}
    </div>
`;

/** What the list says about a panel, one line each. */
export function panelLines({ about, powers, remark, isAllowed, wasAllowed, mistake, version }: PanelSummary): string[] {
    const asks = powers.map(({ text }) => text).join(' ');
    const state = !version ? '' : !powers.length ? 'Shows only its own content.'
        : isAllowed ? `You allowed this: ${asks}`
            : `${wasAllowed ? 'It changed since you allowed it, so it asks again' : 'It asks for this, and you have not allowed it'}: ${asks}`;
    return [about ?? '', state, version && remark ? remark : '', mistake ? `${version ? 'The last good files stay in use.' : 'Cannot be shown.'} ${mistake}` : ''].filter(Boolean);
}

async function askToRemove({ id, name }: PanelSummary): Promise<void> {
    const isSure = await showConfirmDialog({
        type: 'warning', title: `Remove “${name}”?`, message: 'Its folder goes to the bin of this computer, so you can get it back.',
        detail: 'What the panel saved stays in the folder panel-data.', confirmText: 'Remove', cancelText: 'Keep it'
    });
    if (isSure) await window.dram.panels.remove(id);
}

function addRow(list: HTMLElement, panel: PanelSummary): void {
    const { id, name, version, powers, isAllowed } = panel;
    const row = addListRow(list, name, panelLines(panel));
    row.classList.add('theme-row');
    if (version) addRowButton(row, 'Show', name, async () => { showChat(); await openOwnPanel(id); });
    if (isAllowed && powers.length) addRowButton(row, 'Take back', name, () => window.dram.panels.takeBack(id));
    addRowButton(row, 'Open the folder', name, () => window.dram.panels.openFolder(id));
    addRowButton(row, 'Remove', name, () => askToRemove(panel));
}

function draw(): void {
    const box = document.getElementById(LIST);
    if (!box) return;
    const now = ownPanelsNow();
    const pressed = (document.activeElement as HTMLElement | null)?.closest(`#${LIST} button`)?.getAttribute('aria-label');
    box.replaceChildren();
    if (!now) {
        box.textContent = 'DRAM could not read your panels.';
        return;
    }
    document.getElementById('panel-folder')!.textContent = now.folder;
    (document.getElementById('btn-panel-new') as HTMLButtonElement).disabled = !now.readsFolder;
    if (!now.readsFolder || !now.panels.length) {
        add(box, 'p', 'saved-chat-about', now.readsFolder ? 'You have no panels yet.' : 'DRAM runs in safe mode, so your panels are left out. They come back at the next normal start.');
        return;
    }
    const list = add(box, 'ul', 'saved-chats-list');
    for (const panel of now.panels) addRow(list, panel);
    if (!pressed) return;
    // Someone who uses the keyboard stays at the same panel, also when its button went away.
    const buttons = [...list.querySelectorAll('button')];
    const about = pressed.slice(pressed.indexOf(':'));
    (buttons.find((button) => button.getAttribute('aria-label') === pressed) ?? buttons.find((button) => button.getAttribute('aria-label')?.endsWith(about)))?.focus();
}

export function setupPanels(on: (target: any, event: string, handler: (event: any) => void) => void): void {
    const tell = (err: unknown) => { showToast({ message: plainError(err), type: 'error' }); };
    on(document.getElementById('btn-panel-folder'), 'click', () => { window.dram.panels.openFolder(null).catch(tell); });
    on(document.getElementById('btn-panel-new'), 'click', () => { window.dram.panels.make().catch(tell); });
    on(document, 'settingsTabChanged', (event) => {
        if (event.detail?.tab !== 'panels') return;
        draw();
        window.dram.panels.list().then(takeOverview).catch(tell);
    });
    on(document, OWN_PANELS_EVENT, draw);
}
