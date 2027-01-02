/**
 * Which keys run which command, and the one place that listens for them.
 *
 * Invariants:
 * - The user's keys win. A command whose own keys the user gave to another one has none.
 * - Keys that nothing uses go on to the page as if DRAM did not listen.
 */
import { keysOf, readKeys } from '../../shared/shortcuts.js';
import type { Shortcuts } from '../../shared/shortcuts.js';
import { plainError } from './agent-text.js';
import { allActions, canHaveKeys, isReady } from './actions.js';
import type { Action } from './actions.js';
import { showToast } from '../components/dialog-toast.js';

export const isMac = (): boolean => window.dram.platform === 'darwin';

/** The keys of each command, or null. */
export function assignKeys(actions: Pick<Action, 'id' | 'keys'>[], own: Shortcuts): Map<string, string | null> {
    const known = actions.filter(canHaveKeys);
    const taken = new Set(known.map(({ id }) => own[id]).filter(Boolean));
    return new Map(known.map(({ id, keys = null }) => [id, Object.hasOwn(own, id) ? own[id] : keys && !taken.has(keys) ? keys : null]));
}

export function runAction(action: Action): void {
    Promise.resolve().then(() => action.run()).catch((err) => { showToast({ message: plainError(err), type: 'error' }); });
}

let onCapture: ((keys: string | null, problem: string) => void) | null = null;

/** The next keys go to `tell` and run nothing. With a problem it goes on listening. Escape gives null. Call the result to stop. */
export function captureKeys(tell: (keys: string | null, problem: string) => void): () => void {
    const mine: typeof onCapture = (keys, problem) => {
        if (!problem) onCapture = null;
        tell(keys, problem);
    };
    onCapture = mine;
    return () => { if (onCapture === mine) onCapture = null; };
}

function capture(event: KeyboardEvent): void {
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') return onCapture!(null, '');
    const keys = keysOf(event, isMac());
    if (!keys) return;
    try {
        onCapture!(readKeys(keys), '');
    } catch (err) {
        onCapture!(null, err.message);
    }
}

/** A dialog, or the first set-up, has the page for itself. */
export const isCovered = () => document.querySelector('.dialog-overlay, #setup-screen:not(.hidden)') !== null;

export function initShortcuts(own: () => Shortcuts): void {
    document.addEventListener('keydown', (event) => {
        if (onCapture) return capture(event);
        if (event.isComposing) return;
        const keys = keysOf(event, isMac());
        if (!keys || !/Ctrl|Alt|^(Shift\+)?F\d/.test(keys)) return;
        const actions = allActions();
        const assigned = assignKeys(actions, own());
        const action = actions.find(({ id }) => assigned.get(id) === keys);
        if (!action || (isCovered() && !action.isAlways)) return;
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat && isReady(action)) runAction(action);
    }, true);
}
