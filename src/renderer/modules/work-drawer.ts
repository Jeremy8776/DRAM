/**
 * The activity drawer above the message box: what the agent thought, did and changed for one reply.
 * It is drawn from the reply's own record, so it can be opened again at any time.
 *
 * Invariants:
 * - Everything is written as plain text, never as HTML, because it comes from an agent.
 * - A reply that grows never takes the place of one that the user opened, and a closed drawer stays closed
 *   until the next turn.
 */
import { hasWork } from '../../shared/message-parts.js';
import { workLabel, workText } from './work-text.js';

const STARTING = 'Initializing DRAM logic sequence...';

let shown: any = null;
/** The user opened this one, so it stays. */
let isChosen = false;
/** The user closed the drawer, and wants no more of this turn. */
let isDismissed = false;
let isBound = false;

const drawerEl = () => document.getElementById('thinking-drawer');

function setExpanded(isExpanded: boolean): void {
    drawerEl()?.classList.toggle('expanded', isExpanded);
    drawerEl()?.classList.toggle('collapsed', !isExpanded);
}

function bind(drawer: HTMLElement): void {
    if (isBound) return;
    isBound = true;
    drawer.querySelector('.thinking-drawer-header')?.addEventListener('click', (event) => {
        if (!(event.target as Element).closest('.close-thinking-btn')) setExpanded(!drawer.classList.contains('expanded'));
    });
    document.getElementById('btn-close-thinking')?.addEventListener('click', (event) => {
        event.stopPropagation();
        hide();
        isDismissed = true;
    });
}

function draw(status: string, text: string, { isLive = true } = {}): void {
    const drawer = drawerEl();
    if (!drawer) return;
    bind(drawer);
    drawer.classList.remove('hidden');
    drawer.style.display = 'flex';
    if (!drawer.classList.contains('expanded')) setExpanded(false);
    const statusEl = document.getElementById('thinking-status-text');
    const contentEl = document.getElementById('thinking-content');
    drawer.querySelector('.status-dot')?.classList.toggle('pulse', isLive);
    if (statusEl) statusEl.textContent = status.charAt(0).toUpperCase() + status.slice(1).toLowerCase();
    if (!contentEl) return;
    contentEl.textContent = text;
    setTimeout(() => { contentEl.scrollTop = isLive ? contentEl.scrollHeight : 0; }, 10);
}

/** A turn began. It takes the drawer from whatever was in it. */
export function startWork(): void {
    closeWork();
    draw('processing', STARTING);
}

/** The reply on screen has new work, or is finished. */
export function followWork(message: any): void {
    if (!hasWork(message?.parts) || isDismissed || (isChosen && shown !== message)) return;
    shown = message;
    const isThinking = message.streaming && message.parts.at(-1).type === 'thought';
    draw(isThinking ? 'thinking' : message.streaming ? 'system activity' : workLabel(message.parts), workText(message.parts, !message.streaming), { isLive: message.streaming });
}

/** The user wants to see this one, whatever else goes on. */
export function openWork(message: any): void {
    if (!hasWork(message.parts)) return;
    isDismissed = false;
    shown = message;
    isChosen = true;
    setExpanded(true);
    draw(workLabel(message.parts), workText(message.parts, !message.streaming), { isLive: message.streaming });
}

function hide(): void {
    shown = null;
    isChosen = false;
    const drawer = drawerEl();
    if (!drawer) return;
    drawer.classList.add('hidden');
    drawer.style.display = 'none';
    setExpanded(false);
}

/** Another chat is opened, or this one is cleared. */
export function closeWork(): void {
    isDismissed = false;
    hide();
}

/** There is nothing to follow now. A record that the user is reading stays. */
export function settleWork(): void {
    if (!shown || !drawerEl()?.classList.contains('expanded')) hide();
}
