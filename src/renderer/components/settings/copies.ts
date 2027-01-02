/** Settings for the copies that let the user undo a turn: on or off, how much room they take, and deleting them. */
import { renderActionButton, renderSection, renderSwitch } from '../../modules/ui-components.js';
import { plainError, sizeText } from '../../modules/agent-text.js';
import { showConfirmDialog } from '../dialog.js';
import { showToast } from '../dialog-toast.js';

const KEY = 'interface.keepCopies';
const LOST = 'Turns that you have not undone yet can then no longer be undone. Your own files stay as they are.';

export const renderCopies = () => renderSection({
    title: 'Undo',
    subtitle: 'Before and after each turn, DRAM copies what changed in the folder of the chat. The copies stay on this computer.',
    content: `
        ${renderSwitch({ id: 'setting-keep-copies', label: 'Keep copies', description: 'Lets you see and undo what a turn changed. Copies older than 30 days are deleted.', checked: true })}
        ${renderActionButton({ id: 'btn-delete-copies', label: 'Room in use', description: '<span id="copies-size">Not known yet</span>', actionLabel: 'Delete copies' })}
    `
});

const keepSwitch = () => document.getElementById('setting-keep-copies') as HTMLInputElement | null;

async function showSize(): Promise<void> {
    const size = document.getElementById('copies-size');
    if (!size) return;
    size.textContent = await window.dram.changes.size().then((bytes) => (bytes ? sizeText(bytes) : 'None'), plainError);
}

async function deleteCopies(): Promise<void> {
    try {
        await window.dram.changes.deleteAll();
        showToast({ message: 'The copies are deleted.', type: 'success' });
    } catch (err) {
        showToast({ message: `Not all copies could be deleted. ${plainError(err)}`, type: 'error' });
    }
    await showSize();
}

export function showCopies(isOn: boolean): void {
    const input = keepSwitch();
    if (input) input.checked = isOn;
}

export function setupCopies(on: (target: any, event: string, handler: (event: any) => void) => void): void {
    on(keepSwitch(), 'change', async () => {
        const isOn = keepSwitch().checked;
        if (!isOn && !await showConfirmDialog({ type: 'danger', title: 'Stop keeping copies?', message: `The copies that DRAM has are deleted too. ${LOST}`, confirmText: 'Stop and delete', cancelText: 'Cancel' })) {
            keepSwitch().checked = true;
            return;
        }
        // First the setting, so that a turn that starts now makes no new ones.
        await window.dram.storage.set(KEY, isOn);
        if (!isOn) await deleteCopies();
    });
    on(document.getElementById('btn-delete-copies'), 'click', async () => {
        if (await showConfirmDialog({ type: 'danger', title: 'Delete the copies?', message: LOST, confirmText: 'Delete', cancelText: 'Cancel' })) await deleteCopies();
    });
    on(document, 'settingsTabChanged', (event) => { if (event.detail?.tab === 'workspace') void showSize(); });
}
