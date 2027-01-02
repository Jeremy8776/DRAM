/**
 * Shared dialog state management.
 */

let activeDialog = null;

export function setActiveDialog(dialog) {
    activeDialog = dialog || null;
}

export function closeDialog() {
    if (activeDialog) {
        document.removeEventListener('keydown', activeDialog.handleEscape);
        activeDialog.overlay.remove();
        const { onClose } = activeDialog;
        activeDialog = null;
        // Lets a dialog that another one replaces settle as "no" instead of waiting for ever.
        onClose?.();
    }
}





