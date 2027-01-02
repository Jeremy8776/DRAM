/** Says why a message did not go out. What the user wrote stays in the message box. */
import { showToast } from '../components/dialog-toast.js';
import { engineIdOf } from './chat-engines.js';
import { state } from './state.js';

function whyNot(): string {
    // The window opens before a slow engine has started.
    if (state.connecting) return 'The agent is still starting. Your message is not sent yet. Send it again in a moment.';
    if (!engineIdOf(state.currentSessionId)) return 'Choose an agent first, with the Agent button above the chat. Your message is not sent.';
    return 'The agent is not connected. Your message is not sent.';
}

export const tellNotSent = () => showToast({ id: 'not-connected', type: 'warning', message: whyNot() });
