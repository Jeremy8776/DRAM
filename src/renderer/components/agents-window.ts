/** The Agents window: the agents that DRAM has, which one new chats use, and the public ones that can be added. */
import type { AgentsView, KnownAgent } from '../../shared/types/agents.js';
import { findOffers, knownText, listText, offerState, plainError } from '../modules/agent-text.js';
import { refreshEngines } from '../modules/chats.js';
import { addButton, showKnown, showOffer, showOwnCommand } from './agent-details.js';
import type { AgentsPage } from './agent-details.js';
import { closeDialog, setActiveDialog } from './dialog-state.js';
import { add, createDialogOverlay, ensureDialogAnimations } from './dialog-utils.js';
import { showConfirmDialog } from './dialog.js';

const api = () => window.dram.agents;

/** The name opens the agent, unless there is nothing more to see. */
function addRow(list: HTMLElement, title: string, about: string, state: string, onOpen: (() => void) | null): HTMLElement {
    const row = add(list, 'li', 'saved-chat');
    const main = add(row, onOpen ? 'button' : 'div', 'saved-chat-open');
    if (onOpen) {
        (main as HTMLButtonElement).type = 'button';
        main.addEventListener('click', onOpen);
    }
    add(main, 'span', 'saved-chat-title', title);
    add(main, 'span', 'saved-chat-about', about).title = about;
    if (state) add(row, 'span', 'agents-state', state);
    return row;
}

async function askToRemove({ id, name }: KnownAgent): Promise<void> {
    const isSure = await showConfirmDialog({
        title: `Remove ${name}?`,
        message: 'Your chats with it stay, and you can read them, but they cannot go on. What DRAM downloaded for it is deleted. Its own settings and sign-in stay where they are.',
        type: 'danger', confirmText: 'Remove', cancelText: 'Keep'
    });
    if (!isSure) return showAgents();
    try {
        await api().remove(id);
        await showAgents(`${name} was removed.`);
    } catch (err) {
        await showAgents(plainError(err), 'bad');
    }
}

export async function showAgents(message = '', tone: '' | 'bad' = ''): Promise<void> {
    closeDialog();
    const overlay = createDialogOverlay();
    const box = add(overlay, 'div', 'dialog-box dialog-choice agents-window');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.tabIndex = -1;
    let isBusy = false;

    const clear = (title: string) => {
        box.replaceChildren();
        box.scrollTop = 0;
        box.setAttribute('aria-label', title);
        add(box, 'h3', 'dialog-choice-title', title);
        box.focus();
        return box;
    };

    const page: AgentsPage = {
        begin(title) {
            clear(title);
            const back = add(box, 'button', 'agents-link', 'Back to the list') as HTMLButtonElement;
            back.type = 'button';
            back.addEventListener('click', () => {
                if (isBusy) void api().stop();
                void page.showList();
            });
            return box;
        },
        async showList(text = '', textTone = '') {
            clear('Agents');
            const status = add(box, 'p', 'agents-status', text);
            status.setAttribute('role', 'status');
            status.dataset.tone = textTone;
            const loading = add(box, 'p', 'agents-note', 'Looking for agents.');
            let view: AgentsView;
            try {
                [view] = await Promise.all([api().list(), refreshEngines()]);
            } catch (err) {
                loading.textContent = plainError(err);
                return;
            }
            // The user may have closed the window or opened another page.
            if (!loading.isConnected) return;
            loading.remove();
            showKnownAgents(view);
            showOffers(view);
        },
        async showOfferAgain(offerId) {
            const offer = (await api().list()).offers.find(({ id }) => id === offerId);
            if (offer) showOffer(page, offer);
            else await page.showList();
        },
        showOwnCommand: (filled) => showOwnCommand(page, filled),
        setBusy(now) { isBusy = now; }
    };

    async function useForNewChats({ id, name }: KnownAgent, button: HTMLButtonElement) {
        button.disabled = true;
        button.textContent = 'Starting...';
        const { success, error } = await window.dram.gateway.switchEngine(id);
        if (!button.isConnected) return;
        await page.showList(success ? `New chats use ${name}.` : `${name} did not start, so nothing changed. ${error}`, success ? '' : 'bad');
    }

    function showKnownAgents({ known, offers }: AgentsView) {
        add(box, 'h4', 'agents-heading', 'Your agents');
        const list = add(box, 'ul', 'saved-chats-list');
        for (const agent of known) {
            const row = addRow(list, agent.name, knownText(agent), agent.isDefault ? 'For new chats' : '', agent.added && (() => showKnown(page, agent)));
            const offer = offers.find(({ id }) => id === agent.newer?.offerId);
            if (offer) addButton(row, 'New version...', 'no', () => showOffer(page, offer)).setAttribute('aria-label', `Get version ${offer.version} of ${agent.name}`);
            if (!agent.isDefault && agent.isAvailable) {
                const button = addButton(row, 'Use for new chats', 'no', () => useForNewChats(agent, button));
                button.setAttribute('aria-label', `Use ${agent.name} for new chats`);
            }
            if (agent.added && !agent.isDefault) addButton(row, 'Remove', 'no', () => askToRemove(agent)).setAttribute('aria-label', `Remove ${agent.name}`);
        }
    }

    function showOffers(view: AgentsView) {
        add(box, 'h4', 'agents-heading', 'Add an agent');
        add(box, 'p', 'agents-note', listText(view));
        const tools = add(box, 'div', 'agents-tools');
        if (view.source !== 'live') addButton(tools, 'Try again', 'no', () => page.showList());
        addButton(tools, 'Use your own command', 'no', () => page.showOwnCommand());
        if (view.offers.length === 0) return;
        const search = add(tools, 'input', 'mono-input') as HTMLInputElement;
        search.type = 'search';
        search.placeholder = 'Search';
        search.setAttribute('aria-label', 'Search the public agents');
        const list = add(box, 'ul', 'saved-chats-list agents-offers');
        const fill = () => {
            list.replaceChildren();
            const found = findOffers(view.offers, search.value);
            for (const offer of found) addRow(list, offer.name, offer.description, offerState(offer), () => showOffer(page, offer));
            if (found.length === 0) add(list, 'li', 'agents-note', 'No agent in the list fits these words.');
        };
        search.addEventListener('input', fill);
        fill();
    }

    overlay.addEventListener('click', (event) => { if (event.target === overlay && !isBusy) closeDialog(); });
    const handleEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') closeDialog(); };
    document.addEventListener('keydown', handleEscape);
    ensureDialogAnimations();
    setActiveDialog({ overlay, handleEscape, onClose: () => { if (isBusy) void api().stop(); } });
    document.body.appendChild(overlay);
    await page.showList(message, tone);
}
