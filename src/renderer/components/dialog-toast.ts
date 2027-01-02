/**
 * Short notices in the corner.
 *
 * Invariants:
 * - The same words stand there once. A notice that comes again starts its time again.
 * - Bad news stays long enough to be read, and each notice can be closed.
 */
import { escapeHtml } from './dialog-utils.js';

const STACK_ID = 'dram-toast-stack';
const MAX_SHOWN = 4;
const LEAVE_MS = 200;
const USUAL_MS: Record<string, number> = { error: 8000, warning: 6000 };

const svg = (path: string) => `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
const ICONS: Record<string, string> = {
    success: svg('<circle cx="12" cy="12" r="9"></circle><path d="m8 12.5 2.8 2.8L16 9.5"></path>'),
    error: svg('<circle cx="12" cy="12" r="9"></circle><path d="M12 7.5v5.5M12 16.5v.01"></path>'),
    warning: svg('<path d="M12 4 2.8 20h18.4z"></path><path d="M12 10v4.5M12 17.2v.01"></path>'),
    info: svg('<circle cx="12" cy="12" r="9"></circle><path d="M12 11v5.5M12 7.5v.01"></path>')
};
const CLOSE = svg('<path d="M18 6 6 18M6 6l12 12"></path>');

/** By the id that the caller gave, or by the words. */
const shown = new Map<string, { dismiss(): void; element: HTMLElement }>();

function stack(): HTMLElement {
    const known = document.getElementById(STACK_ID);
    if (known) return known;
    const box = document.createElement('div');
    box.id = STACK_ID;
    box.setAttribute('aria-live', 'polite');
    document.body.appendChild(box);
    return box;
}

interface ToastOptions {
    message?: string;
    type?: string;
    /** 0 stays until the user closes it. */
    duration?: number;
    actionLabel?: string;
    onAction?: (() => void | Promise<void>) | null;
    dismissOnAction?: boolean;
    id?: string;
    replace?: boolean;
}

export function showToast({ message = '', type = 'info', duration, actionLabel = '', onAction = null, dismissOnAction = true, id = '', replace = true }: ToastOptions = {}) {
    const kind = type in ICONS ? type : 'info';
    const key = String(id || '').trim() || `${kind} ${message}`;
    if (replace) {
        shown.get(key)?.element.remove();
        shown.delete(key);
    }

    const toast = document.createElement('div');
    toast.className = `toast is-${kind}`;
    toast.innerHTML = `<span class="toast-icon">${ICONS[kind]}</span><span class="toast-words"${kind === 'error' ? ' role="alert"' : ''}>${escapeHtml(message)}</span>${actionLabel ? `<button type="button" class="toast-action-btn">${escapeHtml(actionLabel)}</button>` : ''}<button type="button" class="toast-close" aria-label="Close this notice" title="Close">${CLOSE}</button>`;

    let left = Math.max(0, Number(duration ?? USUAL_MS[kind] ?? 3500) || 0);
    const stays = left === 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let since = 0;
    let isClosing = false;
    const hold = () => {
        if (!timer) return;
        clearTimeout(timer);
        timer = null;
        left = Math.max(0, left - (Date.now() - since));
    };
    const dismiss = () => {
        if (isClosing) return;
        isClosing = true;
        hold();
        toast.className += ' is-closing';
        if (shown.get(key)?.element === toast) shown.delete(key);
        setTimeout(() => toast.remove(), LEAVE_MS);
    };
    const goOn = () => {
        if (stays || isClosing || timer) return;
        since = Date.now();
        timer = setTimeout(() => { timer = null; dismiss(); }, left);
    };

    toast.addEventListener('click', async (event) => {
        const target = event.target as HTMLElement;
        if (target.closest('.toast-close')) return dismiss();
        if (!target.closest('.toast-action-btn')) return;
        try {
            await onAction?.();
        } catch (err) {
            console.warn('[Toast] Action handler failed:', err?.message || err);
        }
        if (dismissOnAction) dismiss();
    });
    // Nobody loses a notice while they read it or reach for its button.
    for (const name of ['mouseenter', 'focusin']) toast.addEventListener(name, hold);
    for (const name of ['mouseleave', 'focusout']) toast.addEventListener(name, goOn);

    stack().appendChild(toast);
    shown.set(key, { dismiss, element: toast });
    // The oldest one that would go by itself makes room.
    if (shown.size > MAX_SHOWN) shown.values().next().value?.dismiss();
    goOn();
    return { dismiss, element: toast };
}
