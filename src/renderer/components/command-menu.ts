/**
 * Opens the agent's own commands when a message starts with "/". A chosen command is sent as ordinary text.
 *
 * Invariants:
 * - The focus stays in the message box.
 * - Escape closes the list until the text no longer starts with "/", so that any text can still be sent.
 */
import type { SessionCommand } from '../../shared/types/session-info.js';
import { commandsOf, commandWaiting, matchCommands } from '../modules/commands.js';
import { elements } from '../modules/elements.js';
import { state } from '../modules/state.js';
import { PopupList } from './popup-list.js';

let list: PopupList | null = null;
let hint: HTMLElement | null = null;
let matches: SessionCommand[] = [];
let drawn = '';
let drawnText = '';
let isDismissed = false;
let send: () => Promise<void> = async () => { };

const input = () => elements.messageInput as HTMLTextAreaElement | null;

function close(): void {
    list?.remove();
    hint?.remove();
    list = null;
    hint = null;
    drawn = '';
    input()?.removeAttribute('aria-controls');
}

function write(text: string): void {
    const box = input()!;
    box.value = text;
    box.dispatchEvent(new Event('input', { bubbles: true }));
}

/** A command that wants input waits for it. Any other one is sent at once, unless it is only filled in. */
function choose({ name, hint: wants }: SessionCommand, isSent: boolean): void {
    close();
    if (wants || !isSent) return write(`/${name} `);
    write(`/${name}`);
    void send();
}

function openList(box: HTMLElement, wanted: string | undefined): void {
    const rows = matches.map(({ name, description, hint: words }) => ({ name: `/${name}`, hint: words, description }));
    const active = matches.findIndex(({ name }) => name === wanted);
    list = new PopupList('Commands of this agent', rows, active, box, (index) => choose(matches[index], true));
    box.parentElement?.appendChild(list.element);
    box.setAttribute('aria-controls', list.element.id);
    list.showActive();
}

function showHint(box: HTMLElement, { name, hint: words }: SessionCommand): void {
    hint = document.createElement('div');
    hint.className = 'popup-list command-hint';
    hint.setAttribute('role', 'status');
    hint.textContent = `/${name}: ${words}`;
    box.parentElement?.appendChild(hint);
}

/** Call it when the text, the chat or the agent's commands may have changed. */
export function refreshCommandMenu(): void {
    const box = input();
    if (!box) return;
    const text = box.value;
    if (!text.startsWith('/')) isDismissed = false;
    const isOpen = !isDismissed && document.activeElement === box;
    const commands = isOpen ? commandsOf(state.currentSessionId) : [];
    const found = matchCommands(text, commands);
    const waiting = commandWaiting(text, commands);
    const wanted = found.length || waiting ? JSON.stringify([text, found, waiting]) : '';
    if (wanted === drawn) return;

    // The agent changed its commands while the user was choosing one.
    const active = list && text === drawnText ? matches[list.active]?.name : undefined;
    close();
    matches = found;
    if (found.length) openList(box, active);
    else if (waiting) showHint(box, waiting);
    drawn = wanted;
    drawnText = text;
}

/** The message box asks this first. Returns true when the key was for the list. */
export function handleCommandKey(event: KeyboardEvent): boolean {
    if (event.key === 'Escape' && (list || hint)) {
        isDismissed = true;
        close();
    } else if (event.key === 'Tab' && list && !event.shiftKey) {
        choose(matches[list.active], false);
    } else {
        return list?.handleKey(event) ?? false;
    }
    event.preventDefault();
    event.stopPropagation();
    return true;
}

/** `sendText` sends what is in the message box. */
export function initCommandMenu(sendText: () => Promise<void>): void {
    send = sendText;
    const box = input();
    box?.setAttribute('aria-autocomplete', 'list');
    box?.addEventListener('input', refreshCommandMenu);
    box?.addEventListener('focus', refreshCommandMenu);
    box?.addEventListener('blur', close);
}
