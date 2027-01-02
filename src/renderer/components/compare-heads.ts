/**
 * The two sides of a comparison on screen: who each one is, how it goes, what came out of it, and "Keep this one".
 *
 * Invariants:
 * - A press or the focus in a side makes its chat the one in use. Nothing is drawn again for that, so the press counts.
 * - Keeping one only brings its work back, after the user saw it. The other side is deleted only after a yes.
 */
import type { WorktreeWork } from '../../shared/types/worktrees.js';
import { onActivity } from '../modules/chat-activity.js';
import { statusOfChat } from '../modules/chat-watch.js';
import { CHANGES_EVENT } from '../modules/changes.js';
import { factsText, otherSideQuestion, sideStatus } from '../modules/compare-text.js';
import { humanizeError } from '../modules/errors.js';
import { otherSide, setTellsBoth, sideName, tellsBoth } from '../modules/pairs.js';
import { shownSides, SIDES } from '../modules/panes.js';
import { state } from '../modules/state.js';
import { switchTab } from '../modules/tabs.js';
import { workedFor } from '../modules/turns.js';
import { lookAt } from '../modules/worktrees.js';
import { showBringBack } from './bring-back.js';
import { showToast } from './dialog-toast.js';
import { add } from './dialog-utils.js';
import { askToDeleteChat } from './worktree-dialogs.js';

/** What each side has that the project lacks, from the last look. */
const works = new Map<string, WorktreeWork | null>();
/** Who worked when it was last drawn. */
const working = new Set<string>();

const sessionOf = (chatId: string) => state.sessions.find(({ id }) => id === chatId);
const hasAnswer = (chatId: string) => Boolean(sessionOf(chatId)?.messages.some(({ role, meta }) => role === 'assistant' && !meta?.failed));
const isBusy = (chatId: string) => ['working', 'blocked'].includes(statusOfChat(chatId));

async function refresh(chatId: string): Promise<void> {
    const id = sessionOf(chatId)?.worktree?.id;
    if (!id) return;
    works.set(chatId, await lookAt(id));
    render();
}

// ---- Keeping one -------------------------------------------------------------

async function keep(chatId: string): Promise<void> {
    const worktree = sessionOf(chatId)?.worktree;
    const other = otherSide(chatId);
    if (!worktree || !other) return;
    const [kept, left] = [sideName(chatId), sideName(other)];
    const askAboutOther = async (isBrought: boolean) => {
        void refresh(chatId);
        const session = sessionOf(other);
        if (session) await askToDeleteChat({ ...session, title: session.name }, otherSideQuestion(kept, left, isBrought));
    };
    const work = await lookAt(worktree.id);
    if (work && !work.hasWork) return askAboutOther(false);
    await showBringBack(chatId, worktree.id, () => { askAboutOther(true).catch(report); });
}

const report = (err: unknown) => { showToast({ message: humanizeError(err), type: 'error' }); };

// ---- Drawing -----------------------------------------------------------------

function buildHead(head: HTMLElement, chatId: string): void {
    head.replaceChildren();
    head.dataset.chat = chatId;
    const words = add(head, 'div', 'pane-words');
    const title = add(words, 'div', 'pane-title');
    add(title, 'h2', 'pane-name');
    add(title, 'span', 'pane-status').setAttribute('role', 'status');
    add(words, 'p', 'pane-facts').title = 'The time includes the wait for your answers';
    const button = add(head, 'button', 'chat-bar-button pane-keep', 'Keep this one') as HTMLButtonElement;
    button.type = 'button';
    button.addEventListener('click', () => { keep(chatId).catch(report); });
}

function tokensOf(chatId: string): number | null {
    const { sessionInputTokens = 0, sessionOutputTokens = 0 } = sessionOf(chatId) ?? {};
    return sessionInputTokens + sessionOutputTokens || null;
}

function drawHead(head: HTMLElement, chatId: string): void {
    if (head.dataset.chat !== chatId) buildHead(head, chatId);
    const write = (name: string, text: string) => {
        const place = head.querySelector(`.${name}`)!;
        if (place.textContent !== text) place.textContent = text;
    };
    const status = statusOfChat(chatId);
    const isAnswered = hasAnswer(chatId);
    write('pane-name', sideName(chatId));
    write('pane-status', sideStatus(status, isAnswered));
    head.dataset.status = status;
    write('pane-facts', isAnswered ? factsText({
        workedMs: workedFor(chatId), tokens: tokensOf(chatId), work: works.get(chatId) ?? null,
        hasChanged: Boolean(sessionOf(chatId)?.messages.some(({ changes }) => changes))
    }) : '');
    const button = head.querySelector<HTMLButtonElement>('.pane-keep')!;
    button.disabled = !isAnswered || isBusy(chatId);
    button.title = !isAnswered ? 'It has no answer yet' : isBusy(chatId) ? 'Wait until it is done, or stop it first' : 'Look at its changes, and put them in the project';
}

function drawTellBoth(isSplit: boolean): void {
    const label = document.getElementById('tell-both') as HTMLLabelElement | null;
    if (!label) return;
    label.hidden = !isSplit;
    if (!isSplit) return;
    const isBoth = tellsBoth(state.currentSessionId);
    label.querySelector('input')!.checked = isBoth;
    label.querySelector('span')!.textContent = isBoth ? 'Send to both agents' : `Send to both agents. Now only ${sideName(state.currentSessionId)} gets the message`;
}

function render(): void {
    const sides = shownSides();
    drawTellBoth(sides !== null);
    if (!sides) return;
    for (const side of SIDES) {
        const chatId = sides[side];
        const head = document.getElementById(`pane-head-${side}`);
        if (!head) continue;
        const wasWorking = working.has(chatId);
        if (isBusy(chatId)) working.add(chatId);
        else working.delete(chatId);
        drawHead(head, chatId);
        document.getElementById(`pane-${side}`)?.setAttribute('aria-label', sideName(chatId));
        if (!works.has(chatId)) {
            works.set(chatId, null);
            void refresh(chatId);
        } else if (wasWorking && !isBusy(chatId)) void refresh(chatId);
    }
}

/** After everything that happens in this moment, because the count of tokens comes just after the end of a turn. */
let isPlanned = false;
function plan(): void {
    if (isPlanned) return;
    isPlanned = true;
    setTimeout(() => {
        isPlanned = false;
        render();
    }, 0);
}

export function initCompareHeads(): void {
    for (const side of SIDES) {
        const use = () => {
            const chatId = shownSides()?.[side];
            if (chatId && chatId !== state.currentSessionId) switchTab(chatId);
        };
        const pane = document.getElementById(`pane-${side}`);
        // Not at the start of a press: a change of chat can move the button away before the press ends. First of all
        // handlers, because Stop is about the chat in use.
        pane?.addEventListener('click', use, { capture: true });
        // The keyboard. A press gives focus too, but without the ring.
        pane?.addEventListener('focusin', (event) => { if ((event.target as HTMLElement).matches(':focus-visible')) use(); });
    }
    document.querySelector('#tell-both input')?.addEventListener('change', (event) => {
        setTellsBoth(state.currentSessionId, (event.target as HTMLInputElement).checked);
        render();
    });
    window.addEventListener('dram:session:changed', render);
    onActivity(plan);
    for (const name of ['dram:chat:changed', 'dram:chat:status']) window.addEventListener(name, plan);
    window.addEventListener(CHANGES_EVENT, (event: any) => {
        const sides = shownSides();
        if (sides && Object.values(sides).includes(event.detail.chatId)) void refresh(event.detail.chatId);
    });
    render();
}
