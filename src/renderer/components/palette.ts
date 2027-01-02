/** The list of everything the user can do now: type a few letters, then press Enter. */
import { showKeys } from '../../shared/shortcuts.js';
import { allActions, findActions, isReady } from '../modules/actions.js';
import type { Action } from '../modules/actions.js';
import { assignKeys, isMac, runAction } from '../modules/shortcuts.js';
import { yoursNow } from '../modules/yours.js';
import { closeDialog, setActiveDialog } from './dialog-state.js';
import { add, createDialogOverlay, ensureDialogAnimations } from './dialog-utils.js';
import { PopupList } from './popup-list.js';

export function showPalette(): void {
    const before = document.activeElement as HTMLElement | null;
    closeDialog();
    const actions = allActions().filter((action) => action.id !== 'commands' && isReady(action));
    const keys = assignKeys(actions, yoursNow()?.shortcuts.value ?? {});
    const overlay = createDialogOverlay();
    const box = add(overlay, 'div', 'dialog-box dialog-choice palette');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', 'All commands');
    const input = add(box, 'input', 'mono-input palette-input') as HTMLInputElement;
    Object.assign(input, { type: 'text', maxLength: 200, placeholder: 'What do you want to do?', autocomplete: 'off', spellcheck: false });
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-label', 'Find a command');
    input.setAttribute('aria-expanded', 'true');
    const status = add(box, 'p', 'palette-status');
    status.setAttribute('role', 'status');

    let list: PopupList | null = null;
    const choose = (action: Action) => {
        closeDialog();
        // Something that opens its own page or dialog takes the focus from here.
        before?.focus?.();
        runAction(action);
    };
    const fill = () => {
        const found = findActions(input.value, actions);
        list?.remove();
        list = null;
        status.textContent = found.length ? '' : 'There is no command with these words now.';
        if (!found.length) return;
        // With words typed the best one is first, and then groups would only break up the order.
        const isSearch = input.value.trim() !== '';
        list = new PopupList('Commands', found.map(({ id, title, group }) => {
            const own = keys.get(id);
            return { name: title, hint: [isSearch ? group : '', own ? showKeys(own, isMac()) : ''].filter(Boolean).join(' · '), ...(isSearch ? {} : { group }) };
        }), 0, input, (index) => choose(found[index]));
        box.append(list.element);
        input.setAttribute('aria-controls', list.element.id);
    };
    input.addEventListener('input', fill);
    input.addEventListener('keydown', (event) => { list?.handleKey(event); });

    const leave = () => {
        closeDialog();
        before?.focus?.();
    };
    overlay.addEventListener('click', (event) => { if (event.target === overlay) leave(); });
    const handleEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') leave(); };
    document.addEventListener('keydown', handleEscape);
    ensureDialogAnimations();
    setActiveDialog({ overlay, handleEscape });
    document.body.appendChild(overlay);
    fill();
    input.focus();
}
