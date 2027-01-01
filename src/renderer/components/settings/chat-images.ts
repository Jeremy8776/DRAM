/** Settings: how much room the images in saved chats take, and deleting them. */
import { plainError, sizeText } from '../../modules/agent-text.js';
import { renderActionButton, renderSection } from '../../modules/ui-components.js';
import { showToast } from '../dialog-toast.js';
import { showConfirmDialog } from '../dialog.js';

export const renderChatImages = () => renderSection({
    title: 'Images in chats',
    subtitle: 'DRAM keeps the images that you send. They stay on this computer, and go when you clear or delete their chat.',
    content: renderActionButton({ id: 'btn-delete-chat-images', label: 'Room in use', description: '<span id="chat-images-size">Not known yet</span>', actionLabel: 'Delete images' })
});

async function showSize(): Promise<void> {
    const size = document.getElementById('chat-images-size');
    const button = document.getElementById('btn-delete-chat-images') as HTMLButtonElement | null;
    if (!size) return;
    const bytes = await window.dram.chats.imageRoom().catch((err) => { size.textContent = plainError(err); return null; });
    if (bytes !== null) size.textContent = bytes ? sizeText(bytes) : 'None';
    if (button) button.disabled = bytes === 0;
}

async function askToDelete(): Promise<void> {
    const isSure = await showConfirmDialog({
        type: 'danger', title: 'Delete the images of all chats?',
        message: 'They are lost for good. The words of every chat stay. An image that is on screen now stays until you close its chat.',
        detail: 'After a restart, a model server no longer sees the images that you sent it before. An agent keeps what it has itself.',
        confirmText: 'Delete', cancelText: 'Keep'
    });
    if (!isSure) return;
    try {
        await window.dram.chats.deleteImages();
        showToast({ message: 'The images are deleted.', type: 'success' });
    } catch (err) {
        showToast({ message: `Not all images could be deleted. ${plainError(err)}`, type: 'error' });
    }
    await showSize();
}

export function setupChatImages(on: (target: any, event: string, handler: (event: any) => void) => void): void {
    on(document.getElementById('btn-delete-chat-images'), 'click', askToDelete);
    on(document, 'settingsTabChanged', (event) => { if (event.detail?.tab === 'workspace') void showSize(); });
}
