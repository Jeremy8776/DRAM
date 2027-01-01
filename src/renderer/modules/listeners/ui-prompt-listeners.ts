/**
 * DRAM Listeners - UI Prompts from Main. A question that names its chat goes to that chat, and the others
 * are shown in a dialog.
 */
import { showChoiceDialog } from '../../components/dialog-choice.js';
import { closeDialog, showConfirmDialog, showNoteDialog, showTextPrompt } from '../../components/dialog.js';
import { addQuestion, withdrawQuestion } from '../questions.js';

export function setupUiPromptListeners() {
    if (typeof window.dram?.on !== 'function') return;

    let shownRequestId = null;

    window.dram.on('ui:prompt', async (payload) => {
        const requestId = payload?.requestId;
        if (!requestId) return;
        if (payload.kind === 'withdraw') {
            if (!withdrawQuestion(requestId) && requestId === shownRequestId) closeDialog();
            return;
        }
        if (payload.sessionKey && (payload.kind === 'choice' || payload.kind === 'secret')) {
            addQuestion(payload);
            return;
        }
        shownRequestId = requestId;

        try {
            const kind = payload?.kind || 'text';

            if (kind === 'note') {
                await showNoteDialog({
                    title: payload?.title || 'Notice',
                    message: payload?.message || '',
                    confirmText: payload?.confirmText || 'OK'
                });
                await window.dram.util.respondPrompt({ requestId, cancelled: false });
                return;
            }

            if (kind === 'choice') {
                const value = await showChoiceDialog(payload);
                await window.dram.util.respondPrompt({ requestId, value, cancelled: value === null });
                return;
            }

            if (kind === 'confirm') {
                const confirmed = await showConfirmDialog({
                    title: payload?.title || 'Confirm',
                    message: payload?.message || '',
                    detail: payload?.detail || '',
                    type: 'confirm',
                    confirmText: payload?.confirmText || 'Continue',
                    cancelText: payload?.cancelText || 'Cancel'
                });
                await window.dram.util.respondPrompt({ requestId, confirmed, cancelled: false });
                return;
            }

            const value = await showTextPrompt({
                title: payload?.title || 'Input Required',
                message: payload?.message || '',
                placeholder: payload?.placeholder || '',
                initialValue: payload?.initialValue || '',
                confirmText: payload?.confirmText || 'Continue',
                cancelText: payload?.cancelText || 'Cancel',
                isSecret: kind === 'secret'
            });

            await window.dram.util.respondPrompt({
                requestId,
                value,
                cancelled: value === null
            });
        } catch (err) {
            await window.dram.util.respondPrompt({
                requestId,
                cancelled: true,
                error: err?.message || String(err)
            });
        } finally {
            if (shownRequestId === requestId) shownRequestId = null;
        }
    });
}






