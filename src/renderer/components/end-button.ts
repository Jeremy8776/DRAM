/**
 * Goes back to the newest message. The chat never moves a reader who scrolled up (modules/list-end.ts), so this is there
 * as long as something stands below.
 */
import { goToEnd, isAtEnd } from '../modules/list-end.js';
import { add } from './dialog-utils.js';

/** Less than this is not worth a button. */
const FAR = 160;

export function addEndButton(list: HTMLElement): void {
    const place = document.createElement('div');
    place.className = 'to-end-place';
    const button = add(place, 'button', 'to-end') as HTMLButtonElement;
    Object.assign(button, { type: 'button', title: 'Go to the newest message', hidden: true });
    button.setAttribute('aria-label', 'Go to the newest message');
    button.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14M6 13l6 6 6-6"></path></svg>';
    const follow = () => { button.hidden = isAtEnd(list) || list.scrollHeight - list.scrollTop - list.clientHeight < FAR; };
    button.addEventListener('click', () => {
        goToEnd(list);
        follow();
        document.getElementById('message-input')?.focus();
    });
    list.addEventListener('scroll', follow, { passive: true });
    new ResizeObserver(follow).observe(list);
    list.after(place);
}
