/**
 * Keeps the end of a chat in view. A list that is at its end stays there when a message grows, or when the list gets
 * lower because a question or the activity drawer opens below it.
 *
 * Invariant: a user who scrolled up to read is never moved.
 */

/** Closer to the end than this counts as at the end. Less than one line of text. */
const NEAR = 16;

type Scrolls = Pick<HTMLElement, 'scrollHeight' | 'scrollTop' | 'clientHeight'>;

export const isAtEnd = (list: Scrolls): boolean => list.scrollHeight - list.scrollTop - list.clientHeight <= NEAR;

export function goToEnd(list: Scrolls): void {
    list.scrollTop = list.scrollHeight;
}

/** Changes something in a list. */
export function keepEnd(list: Scrolls | null | undefined, change: () => void): void {
    const wasAtEnd = list ? isAtEnd(list) : false;
    change();
    if (list && wasAtEnd) goToEnd(list);
}

/** Keeps lists at their end when their size changes: a lower list shows less, and a narrower one has longer messages. */
export function watchSizes(lists: HTMLElement[]): void {
    // The place from before the new size: a message that grows does not send a scroll event.
    const left = new Set<Element>();
    for (const list of lists) {
        list.addEventListener('scroll', () => { if (isAtEnd(list)) left.delete(list); else left.add(list); }, { passive: true });
    }
    const observer = new ResizeObserver((entries) => {
        for (const { target } of entries) if (!left.has(target)) goToEnd(target as HTMLElement);
    });
    for (const list of lists) observer.observe(list);
}
