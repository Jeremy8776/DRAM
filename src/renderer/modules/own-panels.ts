/** What the page knows about the panels that the user added, and what it does for a panel when main asks. */
import type { PanelAsk, PanelChat, PanelKey, PanelOverview, PanelSummary } from '../../shared/types/panels.js';
import { putInMessage } from '../components/message-box.js';
import { onActivity } from './chat-activity.js';
import { plainError } from './agent-text.js';
import { state } from './state.js';

export const OWN_PANELS_EVENT = 'dram:own-panels:changed';
const MAX_MESSAGES = 1000;
const QUIET_MS = 300;

let now: PanelOverview | null = null;
/** What main said last, or null before its first answer. */
export const ownPanelsNow = (): PanelOverview | null => now;
export const findOwnPanel = (id: string): PanelSummary | undefined => now?.panels.find((panel) => panel.id === id);

export function takeOverview(overview: PanelOverview): void {
    now = overview;
    document.dispatchEvent(new CustomEvent(OWN_PANELS_EVENT));
}

/** Only the words that the user and the agent said. Notes of DRAM, files and the agent's work are left out. */
export function readChat({ title, messages = [] }: { title?: string; messages?: any[] }): PanelChat {
    const said = messages.filter(({ role, content }) => (role === 'user' || role === 'assistant') && typeof content === 'string' && content);
    return { title: title || 'Chat', messages: said.slice(-MAX_MESSAGES).map(({ role, content }) => ({ from: role === 'user' ? 'you' : 'agent', text: content })) };
}

/** Main checked already that the user allowed it. */
function doFor(ask: PanelAsk): unknown {
    if (ask.kind === 'read-chat') return readChat(state.sessions.find(({ id }) => id === state.currentSessionId) ?? {});
    putInMessage(ask.text, `The panel “${ask.panel}” added text to your message.`);
    return null;
}

/** The user pressed these keys in a panel, which has the keyboard for itself. */
const passOn = (pressed: PanelKey) => { document.dispatchEvent(new KeyboardEvent('keydown', { ...pressed, bubbles: true, cancelable: true })); };

export async function initOwnPanels(onLeave: () => void): Promise<void> {
    const { panels } = window.dram;
    panels.onChanged(takeOverview);
    panels.onKey(passOn);
    panels.onLeave(onLeave);
    panels.onAsk((id, ask) => {
        try {
            panels.answer(id, { value: doFor(ask) });
        } catch (err) {
            panels.answer(id, { problem: plainError(err) });
        }
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tell = () => {
        clearTimeout(timer);
        timer = setTimeout(() => panels.tellChatChanged(), QUIET_MS);
    };
    window.addEventListener('dram:session:changed', tell);
    onActivity(tell);
    try {
        takeOverview(await panels.list());
    } catch (err) {
        console.error('Your own panels cannot be read:', err);
    }
}
