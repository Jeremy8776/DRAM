/** Puts a text in the message box, below what is there. Nothing is sent. The user does that. */
import { elements } from '../modules/elements.js';
import { showToast } from './dialog-toast.js';

export function putInMessage(text: string, message: string): void {
    const input = elements.messageInput as HTMLTextAreaElement;
    input.value = [input.value.trimEnd(), text].filter(Boolean).join('\n\n');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.scrollTop = input.scrollHeight;
    showToast({ message, type: 'success' });
}
