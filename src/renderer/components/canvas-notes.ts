/**
 * Lets the user point at a place in the canvas, on a page or on a line of code, and write what the agent should do there.
 *
 * Invariants:
 * - The note goes into the message box, and nothing is sent. The user does that.
 * - Only a place that comes while the user picks is taken, and only from the page in the canvas (canvas-picker.ts).
 */
import { registerActions } from '../modules/actions.js';
import type { PickMode } from '../modules/canvas-picker.js';
import { readSpot, spotLabel, spotNote } from '../modules/canvas-spot.js';
import type { Shown, Spot } from '../modules/canvas-spot.js';
import { add } from './dialog-utils.js';
import { openNote } from './note-form.js';

/** Sent by the canvas when it shows something else. `detail` is true for what can have a note. */
export const SHOWN_EVENT = 'dram:canvas:shown';
const HINT = 'Press the place that you want to change. The arrow keys and Enter work too, and Esc stops.';

interface Canvas {
    isOpen(): boolean;
    /** Null while there is nothing. */
    shown(): Shown | null;
}

export function initCanvasNotes({ isOpen, shown }: Canvas): void {
    const frame = document.getElementById('canvas-frame') as HTMLIFrameElement | null;
    const button = document.getElementById('btn-canvas-comment') as HTMLButtonElement | null;
    const place = document.getElementById('canvas-note');
    if (!frame || !button || !place) return;

    let mode: PickMode = 'off';
    // The page has no origin, so there is none to name here. It only hears that the user picks.
    const tell = () => frame.contentWindow?.postMessage({ type: 'dram:pick', mode, color: getComputedStyle(button).getPropertyValue('--accent') }, '*');
    const set = (next: PickMode) => {
        mode = next;
        button.setAttribute('aria-pressed', String(mode === 'pick'));
        button.classList.toggle('active', mode === 'pick');
        tell();
    };
    const end = () => {
        set('off');
        place.replaceChildren();
    };
    const write = (spot: Spot, about: Shown) => {
        set('hold');
        place.replaceChildren();
        const row = add(place, 'p', 'canvas-note-spot', spotLabel(spot));
        openNote(row, button, { label: `Your note on ${spotLabel(spot)}`, write: (note) => spotNote(spot, about, note), onClose: end });
    };

    button.disabled = true;
    button.addEventListener('click', () => {
        if (mode === 'pick') return end();
        place.replaceChildren();
        add(place, 'p', 'canvas-note-spot', HINT).setAttribute('role', 'status');
        set('pick');
        frame.focus();
    });
    window.addEventListener(SHOWN_EVENT, (event) => {
        button.disabled = (event as CustomEvent).detail !== true;
        // A note that is open stays, because the user's words are in it.
        if (button.disabled && mode === 'pick') end();
    });
    frame.addEventListener('load', () => { if (mode !== 'off') tell(); });
    window.addEventListener('message', ({ source, origin, data }) => {
        if (mode !== 'pick' || source !== frame.contentWindow || origin !== 'null' || data?.type !== 'dram:spot') return;
        if (data.isOver === true) {
            end();
            button.focus();
            return;
        }
        const about = shown();
        const spot = about && readSpot(data, about);
        if (spot) write(spot, about);
    });
    registerActions('canvas-notes', () => [{
        id: 'canvas-comment', title: 'Comment on the canvas', group: 'Chat', words: 'point change page code line note',
        isReady: () => isOpen() && !button.disabled, run: () => { if (mode !== 'pick') button.click(); }
    }]);
}
