/** Settings: sizes, the buttons that are shown, and a start without the user's own files. */
import { CHAT_WIDTH, LAYOUT_PARTS, layoutChange, NORMAL_LAYOUT, ZOOM } from '../../../shared/layout.js';
import type { Layout } from '../../../shared/layout.js';
import { plainError } from '../../modules/agent-text.js';
import { renderActionButton, renderSection, renderSelect, renderSwitch } from '../../modules/ui-components.js';
import { layoutNow, YOURS_EVENT, yoursNow } from '../../modules/yours.js';
import { showToast } from '../dialog-toast.js';
import { showConfirmDialog } from '../dialog.js';

const ZOOMS = Array.from({ length: Math.round((ZOOM.max - ZOOM.min) / ZOOM.step) + 1 }, (_each, index) => Math.round((ZOOM.min + index * ZOOM.step) * 10) / 10);
const WIDTHS = [{ value: 650, text: 'Narrow' }, { value: NORMAL_LAYOUT.chatWidth, text: 'Normal' }, { value: 1100, text: 'Wide' }, { value: CHAT_WIDTH.max, text: 'The whole window' }];
const partId = (id: string) => `layout-part-${id}`;

export const renderLayout = () => renderSection({
    title: 'Layout',
    subtitle: 'Sizes, and the buttons that you want to see. A hidden one is still in the list of commands.',
    content: `
        <p id="layout-note" class="saved-chat-about" role="alert"></p>
        ${renderSelect({ id: 'layout-zoom', label: 'Size of everything', description: 'The text, the buttons and the space around them.', value: '1', options: ZOOMS.map((zoom) => ({ value: String(zoom), text: `${Math.round(zoom * 100)}%` })) })}
        ${renderSelect({ id: 'layout-width', label: 'Width of a chat', description: 'How long a line of a message can be.', value: String(NORMAL_LAYOUT.chatWidth), options: WIDTHS.map(({ value, text }) => ({ value: String(value), text })) })}
        ${renderSwitch({ id: 'layout-chat-list', label: 'List of chats beside the chat', description: 'To change its width, or that of a panel, drag the edge.', checked: true })}
        ${LAYOUT_PARTS.map(({ id, name }) => renderSwitch({ id: partId(id), label: `Show ${name}`, description: '', checked: true })).join('')}
        ${renderActionButton({ id: 'btn-layout-file', label: 'Your layout', description: '<span id="layout-file">Not known yet</span>', actionLabel: 'Open the file' })}
        ${renderActionButton({ id: 'btn-layout-reset', label: 'DRAM’s own layout', description: 'Your file is put aside, not deleted.', actionLabel: 'Reset' })}
        ${renderActionButton({ id: 'btn-safe-mode', label: '<span id="safe-mode-label">Safe mode</span>', description: 'Starts DRAM again without your themes, shortcuts, layout, commands and panels, to find out if one of them is the cause of a problem. Your files stay.', actionLabel: 'Restart' })}
    `
});

function setChoice(id: string, value: number, text: string): void {
    const select = document.getElementById(id) as HTMLSelectElement | null;
    if (!select) return;
    select.querySelector('.own-value')?.remove();
    // The file can have any number, and the list only the usual ones.
    if (![...select.options].some((option) => Number(option.value) === value)) select.add(Object.assign(new Option(text, String(value)), { className: 'own-value' }));
    select.value = String(value);
}

function draw(): void {
    const state = yoursNow()?.layout;
    const note = document.getElementById('layout-note');
    if (!state || !note) return;
    const { mistake, file, readsFile } = state;
    const value = layoutNow();
    note.textContent = !readsFile ? 'DRAM runs in safe mode, so this is its own layout. Yours comes back at the next normal start.' : mistake ? `The file has a mistake, so the last good layout stays. ${mistake}` : '';
    note.hidden = !note.textContent;
    document.getElementById('layout-file')!.textContent = file;
    setChoice('layout-zoom', value.zoom, `${Math.round(value.zoom * 100)}%`);
    setChoice('layout-width', value.chatWidth, `${value.chatWidth} pixels`);
    (document.getElementById('layout-chat-list') as HTMLInputElement).checked = value.chatList;
    for (const { id } of LAYOUT_PARTS) (document.getElementById(partId(id)) as HTMLInputElement).checked = !value.hide.includes(id);
    const fields = ['layout-zoom', 'layout-width', 'layout-chat-list', ...LAYOUT_PARTS.map(({ id }) => partId(id))];
    for (const id of fields) (document.getElementById(id) as HTMLInputElement).disabled = !readsFile || mistake !== null;
    document.getElementById('safe-mode-label')!.textContent = readsFile ? 'Safe mode' : 'Leave safe mode';
}

async function askToReset(): Promise<void> {
    const isSure = await showConfirmDialog({
        type: 'warning', title: 'Use DRAM’s own layout?', message: 'The sizes and buttons go back to how DRAM came.',
        detail: 'Your file stays beside the new one, with .old in its name. An older file with that name is replaced.', confirmText: 'Reset', cancelText: 'Keep mine'
    });
    if (!isSure) return;
    const old = await window.dram.yours.reset('layout');
    showToast({ message: old ? `Your file is now ${old}.` : 'You had no layout of your own.', type: 'success' });
}

/** Into safe mode, or out of it. */
export async function askToRestart(): Promise<void> {
    const isSafe = yoursNow()?.layout.readsFile !== false;
    const isSure = await showConfirmDialog({
        type: 'warning', title: isSafe ? 'Restart in safe mode?' : 'Restart with your own files?',
        message: 'DRAM closes and starts again. An agent that is working stops.', confirmText: 'Restart', cancelText: 'Not now'
    });
    if (isSure) await window.dram.yours.restart(isSafe);
}

export function setupLayout(on: (target: any, event: string, handler: (event: any) => void) => void): void {
    const handle = (run: () => Promise<unknown>) => () => {
        run().catch((err) => {
            showToast({ message: plainError(err), type: 'error' });
            // The control shows what holds, not what was tried.
            draw();
        });
    };
    const save = <Name extends keyof Layout>(name: Name, value: Layout[Name]) => window.dram.yours.save('layout', ...layoutChange(name, value));
    const number = (id: string) => Number((document.getElementById(id) as HTMLSelectElement).value);
    on(document.getElementById('layout-zoom'), 'change', handle(() => save('zoom', number('layout-zoom'))));
    on(document.getElementById('layout-width'), 'change', handle(() => save('chatWidth', number('layout-width'))));
    on(document.getElementById('layout-chat-list'), 'change', handle(() => save('chatList', (document.getElementById('layout-chat-list') as HTMLInputElement).checked)));
    for (const { id } of LAYOUT_PARTS) {
        on(document.getElementById(partId(id)), 'change', handle(() => save('hide', LAYOUT_PARTS.map((part) => part.id).filter((part) => !(document.getElementById(partId(part)) as HTMLInputElement).checked))));
    }
    on(document.getElementById('btn-layout-file'), 'click', handle(() => window.dram.yours.openFile('layout')));
    on(document.getElementById('btn-layout-reset'), 'click', handle(askToReset));
    on(document.getElementById('btn-safe-mode'), 'click', handle(askToRestart));
    on(document, 'settingsTabChanged', (event) => { if (event.detail?.tab === 'hardware') draw(); });
    on(document, YOURS_EVENT, draw);
}
