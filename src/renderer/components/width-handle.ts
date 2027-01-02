/**
 * The handles that make the list of chats, or the canvas or panel beside the chat, wider: drag one, use the arrow keys, or
 * double-click to reset. The width is kept in the user's layout.
 *
 * Invariants:
 * - The kept width is the one the user chose. A small window shows less of it (chat-list.css, panel-place.css), and a
 *   larger one shows all of it again.
 * - A narrow window has no handle, because the list or the panel lies over the chat there.
 */
import { CANVAS_WIDTH, CHAT_LIST_WIDTH, NORMAL_LAYOUT, PANEL_WIDTH } from '../../shared/layout.js';
import { keepLayout, layoutNow, showLayout, YOURS_EVENT } from '../modules/yours.js';

const KEY_STEP = 16;

interface Limits {
    min: number;
    max: number;
}

interface WidthHandle {
    handle: HTMLElement;
    /** What gets wider. Null while it is not there. */
    box(): HTMLElement | null;
    /** 1 when the box is on the left of the handle, and -1 when it is on the right. */
    side: 1 | -1;
    limits: Limits;
    /** What the user chose, or null while DRAM chooses. */
    width(): number | null;
    /** For each step of a drag. */
    show(width: number): void;
    /** Null gives the width of DRAM again. */
    keep(width: number | null): void;
}

export const fitWidth = (width: number, { min, max }: Limits): number => Math.round(Math.min(max, Math.max(min, width)));

/** The width after a key, or null for a key that does nothing here. */
export function widthAfterKey(key: string, width: number, limits: Limits, side: 1 | -1): number | null {
    switch (key) {
        case 'ArrowLeft': return fitWidth(width - side * KEY_STEP, limits);
        case 'ArrowRight': return fitWidth(width + side * KEY_STEP, limits);
        case 'Home': return limits.min;
        case 'End': return limits.max;
        default: return null;
    }
}

export function setUpHandle({ handle, box, side, limits, width, show, keep }: WidthHandle): void {
    const onScreen = () => Math.round(box()?.getBoundingClientRect().width ?? 0);
    const tell = () => {
        const now = width() ?? onScreen();
        handle.setAttribute('aria-valuenow', String(now));
        handle.setAttribute('aria-valuetext', `${now} pixels`);
    };
    handle.setAttribute('aria-valuemin', String(limits.min));
    handle.setAttribute('aria-valuemax', String(limits.max));
    tell();
    document.addEventListener(YOURS_EVENT, tell);
    // A panel can open, and a window can change, without news about the layout.
    handle.addEventListener('focus', tell);

    handle.addEventListener('pointerdown', (event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        handle.focus();
        handle.setPointerCapture(event.pointerId);
        handle.classList.add('dragging');
        // From what is on screen, which a small window can make less than the chosen width.
        const start = onScreen();
        let last: number | null = null;
        const move = ({ clientX }: PointerEvent) => {
            last = fitWidth(start + side * (clientX - event.clientX), limits);
            show(last);
            tell();
        };
        const end = () => {
            handle.classList.remove('dragging');
            handle.removeEventListener('pointermove', move);
            handle.removeEventListener('lostpointercapture', end);
            if (last !== null) keep(last);
        };
        handle.addEventListener('pointermove', move);
        // Comes after a release, and also when the system takes the pointer away.
        handle.addEventListener('lostpointercapture', end);
    });
    handle.addEventListener('keydown', (event) => {
        const next = widthAfterKey(event.key, width() ?? onScreen(), limits, side);
        if (next === null) return;
        event.preventDefault();
        keep(next);
    });
    handle.addEventListener('dblclick', () => keep(null));
}

export function initWidthHandles(): void {
    const setUp = (id: string, name: 'chatListWidth' | 'panelWidth' | 'canvasWidth', rest: Pick<WidthHandle, 'box' | 'side' | 'limits'>) => {
        const handle = document.getElementById(id);
        if (!handle) return;
        setUpHandle({
            handle,
            ...rest,
            width: () => layoutNow()[name],
            show: (width) => showLayout(name, width),
            keep: (width) => { void keepLayout(name, width ?? NORMAL_LAYOUT[name]); }
        });
    };
    setUp('chat-list-resize', 'chatListWidth', { box: () => document.getElementById('chat-list'), side: 1, limits: CHAT_LIST_WIDTH });
    setUp('panel-resize', 'panelWidth', { box: () => document.querySelector<HTMLElement>('.changes-panel:not(.collapsed)'), side: -1, limits: PANEL_WIDTH });
    setUp('canvas-resize', 'canvasWidth', { box: () => document.querySelector<HTMLElement>('#canvas-panel:not(.collapsed)'), side: -1, limits: CANVAS_WIDTH });
}
