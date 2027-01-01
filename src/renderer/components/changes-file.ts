/** One changed file that opens to show its lines. In the Changes panel, and before work is brought back. */
import type { FileLines } from '../../shared/types/changes.js';
import { plainError } from '../modules/agent-text.js';
import { showLines } from './changes-lines.js';
import { add } from './dialog-utils.js';

/** `onOpen` runs each time it opens, also now when it starts open. */
export function addFile(parent: HTMLElement, path: string, about: string, isOpen: boolean, onOpen: (content: HTMLElement) => void) {
    const box = add(parent, 'section', 'changes-file');
    const head = add(box, 'div', 'changes-file-head');
    const toggle = add(head, 'button', 'changes-file-name') as HTMLButtonElement;
    toggle.type = 'button';
    add(toggle, 'span', 'changes-path', path).title = path;
    if (about) add(toggle, 'span', 'changes-about', about);
    const content = add(box, 'div', 'changes-file-body');
    const setOpen = (isNowOpen: boolean) => {
        content.hidden = !isNowOpen;
        toggle.setAttribute('aria-expanded', String(isNowOpen));
        if (isNowOpen) onOpen(content);
    };
    toggle.addEventListener('click', () => setOpen(content.hidden));
    setOpen(isOpen);
    return { head, content };
}

/** Reads the lines when the file is opened for the first time. */
export function addFileToRead(parent: HTMLElement, path: string, about: string, isOpen: boolean, read: () => Promise<FileLines>, options?: { canNote: boolean }) {
    let isLoaded = false;
    return addFile(parent, path, about, isOpen, (content) => {
        if (isLoaded) return;
        isLoaded = true;
        content.textContent = 'Reading the lines.';
        read().then((lines) => showLines(content, path, lines, options), (err) => {
            isLoaded = false;
            content.textContent = plainError(err);
        });
    });
}
