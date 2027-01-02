/**
 * DRAM Desktop - Styled Dialog/Confirmation Component
 * Custom styled dialogs that match the Dieter Rams aesthetic
 */

import { closeDialog, setActiveDialog } from './dialog-state.js';
import { createDialogOverlay, ensureDialogAnimations, escapeHtml } from './dialog-utils.js';
import { showNoteDialog, showTextPrompt } from './dialog-note-prompt.js';
import { showToast } from './dialog-toast.js';

/**
 * Show a styled confirmation dialog
 * @param {Object} options
 * @param {string} options.title - Dialog title
 * @param {string} options.message - Main message
 * @param {string} options.detail - Secondary details
 * @param {string} options.type - 'warning', 'danger', 'info', 'confirm'
 * @param {string} options.confirmText - Text for confirm button
 * @param {string} options.cancelText - Text for cancel button
 * @returns {Promise<boolean>} - True if confirmed, false if cancelled
 */
export function showConfirmDialog({
    title = 'Confirm',
    message = 'Are you sure?',
    detail = '',
    type = 'confirm',
    confirmText = 'Confirm',
    cancelText = 'Cancel'
} = {}) {
    return new Promise((resolve) => {
        closeDialog();

        const overlay = createDialogOverlay();

        const typeConfig = {
            warning: { icon: '!', color: 'var(--accent-text)', border: 'var(--accent-border)' },
            danger: { icon: '!', color: 'var(--accent-text)', border: 'var(--accent-border)' },
            info: { icon: 'i', color: 'var(--accent)', border: 'var(--accent-border)' },
            confirm: { icon: '?', color: 'var(--accent)', border: 'var(--accent-border)' }
        };
        const config = typeConfig[type] || typeConfig.confirm;

        overlay.innerHTML = `
            <div class="dialog-box" style="
                background: var(--bg-elevated);
                border: 1px solid ${config.border};
                border-radius: calc(6px * var(--corner-scale));
                padding: 22px 24px;
                max-width: 420px;
                width: 90%;
                box-shadow: 0 10px 30px color-mix(in srgb, var(--shadow) 36%, transparent);
                animation: dialogSlideUp 0.3s cubic-bezier(0.16, 1, 0.3, 1);
            ">
                <div class="dialog-header" style="
                    display: flex;
                    align-items: center;
                    gap: 10px;
                    margin-bottom: 12px;
                ">
                    <div class="dialog-icon" style="
                        width: 28px;
                        height: 28px;
                        border-radius: calc(4px * var(--corner-scale));
                        background: color-mix(in srgb, ${config.color} 10%, transparent);
                        border: 1px solid color-mix(in srgb, ${config.color} 28%, transparent);
                        display: flex;
                        align-items: center;
                        justify-content: center;
                        font-size: calc(12px * var(--text-scale));
                        font-weight: 700;
                        color: ${config.color};
                        letter-spacing: 0.05em;
                    ">${config.icon}</div>
                    <h3 style="
                        margin: 0;
                        font-size: calc(16px * var(--text-scale));
                        font-weight: 600;
                        color: var(--text-primary);
                        letter-spacing: 0.02em;
                    ">${escapeHtml(title)}</h3>
                </div>
                
                <div class="dialog-body" style="
                    margin-bottom: 18px;
                ">
                    <p style="
                        margin: 0 0 8px 0;
                        font-size: calc(14px * var(--text-scale));
                        line-height: 1.6;
                        color: var(--text-primary);
                        overflow-wrap: anywhere;
                    ">${escapeHtml(message)}</p>
                    ${detail ? `<p style="
                        margin: 0;
                        font-size: calc(12px * var(--text-scale));
                        line-height: 1.5;
                        color: var(--text-secondary);
                        white-space: pre-wrap;
                        overflow-wrap: anywhere;
                        max-height: 40vh;
                        overflow-y: auto;
                    ">${escapeHtml(detail)}</p>` : ''}
                </div>
                
                <div class="dialog-footer" style="
                    display: flex;
                    gap: 8px;
                    justify-content: flex-end;
                ">
                    <button class="dialog-btn dialog-btn-cancel" style="
                        padding: 8px 14px;
                        border: 1px solid var(--border);
                        background: transparent;
                        color: var(--text-secondary);
                        border-radius: calc(4px * var(--corner-scale));
                        font-size: calc(12px * var(--text-scale));
                        cursor: pointer;
                        transition: all 0.15s ease;
                        font-family: inherit;
                    ">${escapeHtml(cancelText)}</button>
                    <button class="dialog-btn dialog-btn-confirm" style="
                        padding: 8px 14px;
                        border: 1px solid color-mix(in srgb, ${config.color} 60%, transparent);
                        background: color-mix(in srgb, ${config.color} 22%, var(--bg-elevated));
                        color: var(--text-primary);
                        border-radius: calc(4px * var(--corner-scale));
                        font-size: calc(12px * var(--text-scale));
                        font-weight: 500;
                        cursor: pointer;
                        transition: all 0.15s ease;
                        font-family: inherit;
                        box-shadow: none;
                    ">${escapeHtml(confirmText)}</button>
                </div>
            </div>
        `;

        ensureDialogAnimations();

        const cancelBtn = overlay.querySelector('.dialog-btn-cancel');
        const confirmBtn = overlay.querySelector('.dialog-btn-confirm');

        cancelBtn.addEventListener('click', () => {
            closeDialog();
            resolve(false);
        });

        confirmBtn.addEventListener('click', () => {
            resolve(true);
            closeDialog();
        });

        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) {
                closeDialog();
                resolve(false);
            }
        });

        const handleEscape = (e) => {
            if (e.key === 'Escape') {
                closeDialog();
                resolve(false);
            }
        };
        document.addEventListener('keydown', handleEscape);

        setActiveDialog({ overlay, handleEscape, onClose: () => resolve(false) });
        document.body.appendChild(overlay);
    });
}

export { closeDialog };
export { showNoteDialog };
export { showTextPrompt };
export { showToast };

/**
 * Legacy wrapper for showMessage using styled dialog
 * @param {Object} options - Same as Electron's dialog.showMessageBox options
 * @returns {Promise<{response: number}>}
 */
export async function showStyledMessage({
    type = 'info',
    title = '',
    message = '',
    detail = '',
    buttons = ['OK', 'Cancel']
} = {}) {
    const typeMap = {
        warning: 'warning',
        error: 'danger',
        info: 'info',
        question: 'confirm'
    };

    const confirmed = await showConfirmDialog({
        title: title || message,
        message: detail || message,
        detail: detail ? message : '',
        type: typeMap[type] || 'info',
        confirmText: buttons[1] || buttons[0],
        cancelText: buttons[0] === 'OK' ? 'Cancel' : buttons[0]
    });

    return { response: confirmed ? 1 : 0 };
}




