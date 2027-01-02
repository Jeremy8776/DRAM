/**
 * The part of "comment on the canvas" that runs inside the canvas: it marks what the pointer is on, and says what was
 * picked. A page in the canvas has no origin, so DRAM cannot look into it from outside.
 *
 * Invariants:
 * - It does nothing until DRAM asks, and then only names a place. It gives the page no power that it did not have.
 * - The page's own scripts run beside it and could say anything in its name. So `readSpot` (canvas-spot.ts) treats what
 *   comes back as words from an agent, and the user sees them before they go anywhere.
 * - While the user picks, a press reaches nothing in the page.
 */
export type PickMode = 'off' | 'pick' | 'hold';

/** Is turned into text, so it can use nothing from outside itself. */
function picker(): void {
    document.currentScript?.remove();
    let mode = 'off';
    let at: Element | null = null;
    const mark = document.createElement('div');
    mark.style.cssText = 'all:initial;position:fixed;z-index:2147483647;pointer-events:none;box-sizing:border-box;border:2px solid;outline:1px solid Canvas';

    const draw = () => {
        if (mode === 'off' || !at?.isConnected) return mark.remove();
        const { left, top, width, height } = at.getBoundingClientRect();
        Object.assign(mark.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
        if (!mark.isConnected) document.documentElement.append(mark);
    };
    const go = (to: Element | null | undefined) => {
        if (!to) return;
        at = to.closest('[data-dram-line]') ?? to;
        draw();
    };
    const isSeen = (each: Element) => each !== mark && each.getClientRects().length > 0;
    const beside = (from: Element, step: 'nextElementSibling' | 'previousElementSibling') => {
        let next = from[step];
        while (next && !isSeen(next)) next = next[step];
        return next;
    };
    const first = (parent: Element) => [...parent.children].find(isSeen);

    const nameOf = (each: Element) => {
        const tag = each.tagName.toLowerCase();
        if (each.id) return `${tag}#${each.id}`;
        const same = [...each.parentElement?.children ?? []].filter(({ tagName }) => tagName === each.tagName);
        return tag + [...each.classList].slice(0, 2).map((name) => `.${name}`).join('') + (same.length > 1 ? `:nth-of-type(${same.indexOf(each) + 1})` : '');
    };
    const pathOf = (each: Element) => {
        const names: string[] = [];
        for (let now: Element | null = each; now && names.length < 5; now = now.parentElement) {
            if (now === document.documentElement || (now === document.body && names.length)) break;
            names.unshift(nameOf(now));
            if (now.id) break;
        }
        return names.join(' > ');
    };
    const pick = () => {
        if (!at) return;
        const words = ['aria-label', 'alt', 'placeholder'].map((name) => at!.getAttribute(name)).find(Boolean) ?? (at as HTMLElement).innerText ?? at.textContent ?? '';
        const line = at.getAttribute('data-dram-line');
        const text = line ? at.lastElementChild?.textContent ?? '' : words;
        window.parent.postMessage({ type: 'dram:spot', line: Number(line) || null, tag: at.tagName.toLowerCase(), path: pathOf(at), text: text.slice(0, 1000) }, '*');
    };

    const underPointer = ({ clientX, clientY }: MouseEvent) => document.elementsFromPoint(clientX, clientY).find(isSeen);
    const stop = (event: Event) => {
        if (mode !== 'pick') return false;
        event.preventDefault();
        event.stopImmediatePropagation();
        return true;
    };
    for (const name of ['click', 'dblclick', 'auxclick', 'contextmenu', 'mousedown', 'mouseup', 'pointerdown', 'submit']) window.addEventListener(name, stop, true);
    window.addEventListener('pointermove', (event) => { if (mode === 'pick') go(underPointer(event)); }, true);
    window.addEventListener('pointerup', (event) => {
        if (!stop(event) || event.button !== 0) return;
        go(underPointer(event));
        pick();
    }, true);
    window.addEventListener('keydown', (event) => {
        if (mode !== 'pick' || event.ctrlKey || event.altKey || event.metaKey) return;
        const now = at?.isConnected ? at : null;
        const moves: Record<string, () => unknown> = {
            ArrowDown: () => go(now ? beside(now, 'nextElementSibling') : document.querySelector('[data-dram-line]') ?? first(document.body)),
            ArrowUp: () => now && go(beside(now, 'previousElementSibling')),
            ArrowRight: () => now && go(first(now)),
            ArrowLeft: () => now && now.parentElement !== document.documentElement && go(now.parentElement),
            Enter: pick,
            Escape: () => window.parent.postMessage({ type: 'dram:spot', isOver: true }, '*')
        };
        if (!Object.hasOwn(moves, event.key)) return;
        stop(event);
        moves[event.key]();
        at?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        draw();
    }, true);
    window.addEventListener('scroll', draw, true);
    window.addEventListener('resize', draw);
    window.addEventListener('message', (event) => {
        if (event.source !== window.parent || event.data?.type !== 'dram:pick') return;
        mode = String(event.data.mode);
        // The colour of the theme, which a page in the canvas does not have.
        mark.style.color = String(event.data.color);
        mark.style.background = 'color-mix(in srgb, currentColor 14%, transparent)';
        if (mode === 'pick') at = null;
        document.documentElement.style.cursor = mode === 'pick' ? 'crosshair' : '';
        draw();
    });
}

/** The page with the script in it. It comes first, so that no script of the page gets a press before it. */
export function withPicker(html: string): string {
    const script = `<script>(${picker})()</script>`;
    // Before the doctype, it would change how the page is drawn.
    for (const start of [/<head(\s[^>]*)?>/i, /<html(\s[^>]*)?>/i, /<!doctype[^>]*>/i]) {
        const found = start.exec(html);
        if (found) return html.slice(0, found.index + found[0].length) + script + html.slice(found.index + found[0].length);
    }
    return script + html;
}
