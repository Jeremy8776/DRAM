/**
 * The handle between the list of chats and the page: drag it, use the arrow keys, or double-click to reset.
 *
 * Invariants:
 * - The saved width is the one the user chose. A small window shows less of it (chat-list.css), and a larger
 *   one shows all of it again.
 * - A narrow window has no handle, because the list lies over the chat there.
 */
export const DEFAULT_WIDTH = 232;
export const MIN_WIDTH = 180;
export const MAX_WIDTH = 480;
const KEY_STEP = 16;
const WIDTH_KEY = 'interface.chatListWidth';

/** A width the list can have. Anything that is not a number gives the normal one. */
export function fitWidth(value: unknown): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_WIDTH;
    return Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, value)));
}

/** The width after a key, or null for a key that does nothing here. */
export function widthAfterKey(key: string, width: number): number | null {
    switch (key) {
        case 'ArrowLeft': return fitWidth(width - KEY_STEP);
        case 'ArrowRight': return fitWidth(width + KEY_STEP);
        case 'Home': return MIN_WIDTH;
        case 'End': return MAX_WIDTH;
        default: return null;
    }
}

export async function initChatListWidth(): Promise<void> {
    const handle = document.getElementById('chat-list-resize');
    const list = document.getElementById('chat-list');
    if (!handle || !list) return;
    let width = fitWidth(await window.dram.storage.get(WIDTH_KEY));

    const show = (next: number) => {
        width = next;
        document.documentElement.style.setProperty('--chat-list-width', `${width}px`);
        handle.setAttribute('aria-valuenow', String(width));
        handle.setAttribute('aria-valuetext', `${width} pixels`);
    };
    const save = () => {
        window.dram.storage.set(WIDTH_KEY, width).catch((err) => console.error('[Chats] Could not save the width of the list:', err));
    };
    handle.setAttribute('aria-valuemin', String(MIN_WIDTH));
    handle.setAttribute('aria-valuemax', String(MAX_WIDTH));
    show(width);

    handle.addEventListener('pointerdown', (event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        handle.focus();
        handle.setPointerCapture(event.pointerId);
        handle.classList.add('dragging');
        // From what is on screen, which a small window can make less than the chosen width.
        const offset = list.getBoundingClientRect().width - event.clientX;
        const before = width;
        const move = ({ clientX }: PointerEvent) => show(fitWidth(clientX + offset));
        const end = () => {
            handle.classList.remove('dragging');
            handle.removeEventListener('pointermove', move);
            handle.removeEventListener('lostpointercapture', end);
            if (width !== before) save();
        };
        handle.addEventListener('pointermove', move);
        // Comes after a release, and also when the system takes the pointer away.
        handle.addEventListener('lostpointercapture', end);
    });
    handle.addEventListener('keydown', (event) => {
        const next = widthAfterKey(event.key, width);
        if (next === null) return;
        event.preventDefault();
        show(next);
        save();
    });
    handle.addEventListener('dblclick', () => {
        show(DEFAULT_WIDTH);
        save();
    });
}
