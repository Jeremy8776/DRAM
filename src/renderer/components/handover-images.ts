/** The images that go along at a hand-over: the user sees each one, and can leave them all out. */
import { pictureOf } from '../modules/saved-images.js';
import { add } from './dialog-utils.js';

export interface ImageField {
    input: HTMLInputElement;
    /** Empty hides the field. */
    show(images: string[]): void;
    /** What the user wants to send. */
    chosen(): string[];
}

export function addImageField(form: HTMLElement): ImageField {
    const field = add(form, 'label', 'handover-kind');
    const input = add(field, 'input', '') as HTMLInputElement;
    Object.assign(input, { type: 'checkbox', checked: true });
    const words = add(field, 'span', 'handover-kind-words');
    const name = add(words, 'span', 'handover-kind-name');
    add(words, 'span', 'agents-note', 'You sent these in the chat before. The new agent gets them with the text.');
    const row = add(words, 'span', 'handover-images');
    let shown: string[] = [];
    field.hidden = true;
    return {
        input,
        show(images) {
            shown = images;
            field.hidden = images.length === 0;
            name.textContent = `Send ${images.length === 1 ? '1 image' : `${images.length} images`} along`;
            row.replaceChildren(...images.map(pictureOf));
        },
        chosen: () => (input.checked ? shown : [])
    };
}
