/**
 * The images that go along at a hand-over: the user sees each one, and can leave out any of them.
 *
 * Invariant: an image that the user left out stays out when they look at another way of handing over.
 */
import { pictureOf } from '../modules/saved-images.js';
import type { ImageRemark } from '../modules/handover-text.js';
import { add } from './dialog-utils.js';

export interface ImageField {
    /** Empty hides the field. */
    show(images: string[]): void;
    /** What the user should know about the agent and images. Null when there is nothing to say. */
    remark(remark: ImageRemark | null): void;
    /** What goes to the agent. */
    chosen(): string[];
}

/** `onChange` runs after each choice of the user. */
export function addImageField(form: HTMLElement, onChange: () => void): ImageField {
    const field = add(form, 'div', 'handover-image-field');
    const head = add(field, 'label', 'handover-kind');
    const all = add(head, 'input', '') as HTMLInputElement;
    all.type = 'checkbox';
    const words = add(head, 'span', 'handover-kind-words');
    const name = add(words, 'span', 'handover-kind-name');
    const note = add(words, 'span', 'agents-note');
    note.setAttribute('role', 'status');
    const row = add(field, 'div', 'handover-images');
    const left = new Set<string>();
    let shown: string[] = [];
    let boxes: HTMLInputElement[] = [];
    let about: ImageRemark | null = null;
    field.hidden = true;

    const chosen = () => (about?.isBlocked ? [] : shown.filter((image) => !left.has(image)));
    const draw = () => {
        const count = chosen().length;
        const total = shown.length === 1 ? '1 image' : `${shown.length} images`;
        name.textContent = `Send ${count > 0 && count < shown.length ? `${count} of ${total}` : total} along`;
        note.textContent = about?.text ?? 'You sent these in the chat before. The new agent gets them with the text.';
        all.checked = count > 0 && count === shown.length;
        all.indeterminate = count > 0 && count < shown.length;
        // The same image can be there twice, and then both go or stay.
        boxes.forEach((box, i) => { box.checked = !about?.isBlocked && !left.has(shown[i]); });
        for (const box of [all, ...boxes]) box.disabled = Boolean(about?.isBlocked);
    };
    const keep = (images: string[], isOn: boolean) => {
        for (const image of images) {
            if (isOn) left.delete(image);
            else left.add(image);
        }
        draw();
        onChange();
    };
    all.addEventListener('change', () => keep(shown, all.checked));

    return {
        show(images) {
            shown = images;
            boxes = [];
            field.hidden = images.length === 0;
            row.replaceChildren();
            images.forEach((image, i) => {
                // The box above is enough for one image.
                const place = images.length > 1 ? add(row, 'label', 'handover-image') : row;
                if (images.length > 1) {
                    const box = add(place, 'input', '') as HTMLInputElement;
                    box.type = 'checkbox';
                    box.setAttribute('aria-label', `Send image ${i + 1} of ${images.length} along`);
                    box.addEventListener('change', () => keep([image], box.checked));
                    boxes.push(box);
                }
                place.appendChild(pictureOf(image));
            });
            draw();
        },
        remark(remark) {
            about = remark;
            draw();
        },
        chosen
    };
}
