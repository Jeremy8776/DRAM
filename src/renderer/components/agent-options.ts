/**
 * The agent's own options as small menus beside the message box. What does not fit goes behind "More".
 *
 * Invariants:
 * - Before the agent opens the chat, it shows what the agent said last time, and the title of each option says so.
 *   What the user picks then is set before the first message goes out (`acp-chat-info.ts`).
 * - It shows what the agent reported, and a new value only while the agent is being asked for it. A refusal
 *   puts the old value back and says why.
 * - An engine that works with DRAM's own model keeps DRAM's own controls.
 */
import { actsUnasked, kindOf } from '../../shared/session-options.js';
import type { SessionOption } from '../../shared/types/session-info.js';
import { engineOf } from '../modules/chat-engines.js';
import { canChange, countFitting, labelOf, orderOptions, rowsOf, UNASKED_WARNING, valueName } from '../modules/option-rows.js';
import type { OptionRow } from '../modules/option-rows.js';
import { addMessageTo } from '../modules/renderer.js';
import { infoOf, setOption, usesDramModel } from '../modules/session-info.js';
import { state } from '../modules/state.js';
import { PopupList } from './popup-list.js';

const MORE = 'more';
const GAP = 4;
const NOT_OPEN = 'From the last time. The agent opens this chat with your next message.';

/** What each chat's agent is being asked for. One change at a time, because one can change another. */
const asking = new Map<string, Pick<OptionRow, 'optionId' | 'value'>>();
let shown: SessionOption[] = [];
let drawn = '';
let menu: { list: PopupList; button: HTMLElement } | null = null;
let sizes: ResizeObserver | null = null;

const getBar = () => document.getElementById('agent-options');
const itemsOf = (bar: HTMLElement) => [...bar.children] as HTMLElement[];

function currentOptions(chatId: string): SessionOption[] {
    if (usesDramModel(chatId)) return [];
    const change = asking.get(chatId);
    return orderOptions(infoOf(chatId)?.options ?? []).map((option) => (option.id === change?.optionId ? { ...option, value: change.value } : option));
}

// ---- Changing ----------------------------------------------------------------

async function change({ optionId, value }: Pick<OptionRow, 'optionId' | 'value'>): Promise<void> {
    const chatId = state.currentSessionId;
    const findOption = () => infoOf(chatId)?.options.find(({ id }) => id === optionId);
    const option = findOption();
    if (!option || option.value === value || asking.has(chatId)) return;
    asking.set(chatId, { optionId, value });
    renderAgentOptions();
    try {
        await setOption(chatId, optionId, value);
    } catch (err: any) {
        const now = findOption();
        const reason = String(err.message).replace(/\.$/, '');
        // In the chat, because a toast covers these controls.
        addMessageTo(chatId, 'note', `${engineOf(chatId)?.name ?? 'The agent'} did not change "${option.name}": ${reason}.${now ? ` It is still "${valueName(now)}".` : ''}`);
    } finally {
        asking.delete(chatId);
        renderAgentOptions();
    }
}

// ---- The menu ----------------------------------------------------------------

function closeMenu(isFocusKept = false): void {
    if (!menu) return;
    const { list, button } = menu;
    menu = null;
    button.setAttribute('aria-expanded', 'false');
    list.remove();
    if (isFocusKept) button.focus();
}

function openMenu(button: HTMLElement, options: SessionOption[]): void {
    closeMenu();
    const isShared = button.dataset.option === MORE;
    const rows = rowsOf(options, isShared);
    const list = new PopupList(isShared ? 'More options' : options[0].name, rows, rows.findIndex(({ isSelected }) => isSelected), null, (index) => {
        closeMenu(true);
        void change(rows[index]);
    });
    menu = { list, button };
    button.setAttribute('aria-expanded', 'true');

    list.element.addEventListener('focusout', () => closeMenu());
    list.element.addEventListener('keydown', (event) => {
        if (list.handleKey(event)) return;
        if (event.key === 'Escape' || event.key === 'Tab') closeMenu(true);
        else if (event.key === ' ') list.chooseActive();
        else if (event.key === 'Home') list.activate(0);
        else if (event.key === 'End') list.activate(rows.length - 1);
        else return;
        // Tab goes on to the next control, from the button.
        if (event.key !== 'Tab') event.preventDefault();
        event.stopPropagation();
    });

    const box = button.closest<HTMLElement>('.command-container')!;
    box.appendChild(list.element);
    const left = button.getBoundingClientRect().left - box.getBoundingClientRect().left;
    list.element.style.left = `${Math.max(0, Math.min(left, box.clientWidth - list.element.offsetWidth))}px`;
    list.element.focus();
    list.showActive();
}

// ---- The bar -----------------------------------------------------------------

function makeItem(option: SessionOption, isBusy: boolean, isOpen: boolean): HTMLElement {
    const isSwitch = typeof option.value === 'boolean';
    const { name, value } = labelOf(option);
    const item = document.createElement(canChange(option) ? 'button' : 'span');
    const isUnasked = actsUnasked(option);
    item.className = `agent-option${isUnasked ? ' unasked' : ''}`;
    item.dataset.option = option.id;
    item.title = [`${option.name}: ${valueName(option)}`, isUnasked && `${UNASKED_WARNING}.`, option.description, !isOpen && NOT_OPEN].filter(Boolean).join('\n');
    if (name) {
        const label = document.createElement('span');
        label.className = 'agent-option-name';
        label.textContent = name;
        item.append(label);
    }
    const words = document.createElement('span');
    words.className = 'agent-option-value';
    words.textContent = value;
    item.append(words);
    if (!(item instanceof HTMLButtonElement)) return item;

    item.type = 'button';
    item.setAttribute('aria-label', isSwitch ? option.name : `${option.name}: ${value}`);
    if (isUnasked) item.setAttribute('aria-description', UNASKED_WARNING);
    if (isBusy) item.setAttribute('aria-disabled', 'true');
    if (isSwitch) {
        item.setAttribute('role', 'switch');
        item.setAttribute('aria-checked', String(option.value));
        item.addEventListener('click', () => { void change({ optionId: option.id, value: !option.value }); });
    } else {
        makeOpener(item, () => [option], isBusy);
    }
    return item;
}

function makeOpener(button: HTMLButtonElement, getOptions: () => SessionOption[], isBusy: boolean): void {
    button.classList.add('opens');
    button.setAttribute('aria-haspopup', 'listbox');
    button.setAttribute('aria-expanded', 'false');
    // Without this, the press closes an open menu, and the click then opens it again.
    button.addEventListener('mousedown', (event) => { if (menu?.button === button) event.preventDefault(); });
    const toggle = () => {
        if (menu?.button === button) closeMenu(true);
        else if (!isBusy) openMenu(button, getOptions());
    };
    button.addEventListener('click', toggle);
    button.addEventListener('keydown', (event) => {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        event.preventDefault();
        toggle();
    });
}

function makeMore(isBusy: boolean): HTMLElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'agent-option';
    button.dataset.option = MORE;
    button.textContent = 'More';
    makeOpener(button, () => shown.filter((_, index) => itemsOf(getBar()!)[index].classList.contains('hidden')), isBusy);
    return button;
}

/** Hides the last options when there is no room for them, and "More" when there is. */
function fit(): void {
    const bar = getBar();
    if (!bar || shown.length === 0 || bar.clientWidth === 0) return;
    const items = itemsOf(bar);
    const before = items.map((item) => item.classList.contains('hidden'));
    items.forEach((item) => item.classList.remove('hidden'));
    const widths = items.map((item) => item.offsetWidth);
    const more = items.at(-1)!;
    const count = countFitting(widths.slice(0, -1), GAP, bar.clientWidth, widths.at(-1)!);
    const rest = shown.slice(count);
    items.forEach((item, index) => item.classList.toggle('hidden', item === more ? !rest.some(canChange) : index >= count));
    const isUnasked = rest.some((option) => actsUnasked(option));
    more.classList.toggle('unasked', isUnasked);
    more.title = [...rest.map((option) => `${option.name}: ${valueName(option)}`), isUnasked && `${UNASKED_WARNING}.`].filter(Boolean).join('\n');
    if (items.some((item, index) => item.classList.contains('hidden') !== before[index])) closeMenu();
}

/** Call it when the chat, or what its agent says, may have changed. */
export function renderAgentOptions(): void {
    const bar = getBar();
    if (!bar) return;
    const chatId = state.currentSessionId;
    const options = currentOptions(chatId);
    const isBusy = asking.has(chatId);
    const isOpen = infoOf(chatId)?.isOpen !== false;
    // An agent reports often while it works. An open menu must survive that.
    const wanted = JSON.stringify([chatId, options, isBusy, isOpen]);
    if (wanted === drawn) return;
    drawn = wanted;
    shown = options;

    const focused = menu?.button.dataset.option ?? (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('#agent-options [data-option]')?.dataset.option;
    closeMenu();
    bar.replaceChildren(...(options.length ? [...options.map((option) => makeItem(option, isBusy, isOpen)), makeMore(isBusy)] : []));
    bar.classList.toggle('hidden', options.length === 0);
    // The model's own menu says what this label says.
    document.getElementById('model-info-trigger')?.classList.toggle('hidden', options.some((option) => kindOf(option) === 'model'));
    fit();
    if (!sizes) {
        sizes = new ResizeObserver(fit);
        sizes.observe(bar);
    }
    if (focused) itemsOf(bar).find((item) => item.dataset.option === focused)?.focus();
}
