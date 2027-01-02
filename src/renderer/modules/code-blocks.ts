/**
 * Code in a message: a box with the language, a copy button, and a way to open it in the canvas.
 * Long code is cut, and the box says so.
 */
import { escapeHtml } from './utils.js';

const MAX_KEPT = 600;
const LINES_IN_CHAT = 20;
/** Code that is a little longer is shown whole. Hiding three lines helps nobody. */
const ROOM = 5;

const NAMES: Record<string, string> = { py: 'python', js: 'javascript', ts: 'typescript', sh: 'bash', shell: 'bash', yml: 'yaml' };

let counter = 0;
const blocks = new Map<string, { language: string; content: string }>();
/** A reply is drawn again with every word, and its blocks keep their ids. */
const ids = new Map<string, string>();
const boundLists = new WeakSet();

function nameOf(language: string): string {
    const lower = String(language || '').trim().toLowerCase();
    return NAMES[lower] || lower || 'text';
}

function remember(language: string, content: string): string {
    const key = `${language}\n${content}`;
    const known = ids.get(key);
    if (known && blocks.has(known)) return known;
    const id = `code-${++counter}`;
    if (blocks.size >= MAX_KEPT) {
        const [oldest, block] = blocks.entries().next().value!;
        blocks.delete(oldest);
        ids.delete(`${block.language}\n${block.content}`);
    }
    ids.set(key, id);
    blocks.set(id, { language, content });
    return id;
}

/** The tasks that a lead wrote for its team. The Team panel has the rest, and the user changes them there. */
function renderPlan(code: string, isOpen: boolean): string {
    const titles = [...code.matchAll(/"title"\s*:\s*("(?:[^"\\\n]|\\.)*")/g)].map(([, text]) => { try { return String(JSON.parse(text)); } catch { return text; } });
    return `<div class="code-block-canvas"><div class="code-block-toolbar"><span class="code-block-lang">${isOpen ? 'Writing the plan' : 'Plan for the team'}</span></div><ol class="team-block-list">${titles.map((title) => `<li>${escapeHtml(title)}</li>`).join('')}</ol></div>`;
}

/** No line breaks between the tags: a message shows every one it holds. An open block is not at its end yet. */
export function renderCodeBlock(language: string, code: string, isOpen = false): string {
    const name = nameOf(language);
    if (name === 'team') return renderPlan(code, isOpen);
    const content = String(code || '').replace(/\r\n/g, '\n').replace(/\n$/, '');
    const lines = content.split('\n');
    const isCut = lines.length > LINES_IN_CHAT + ROOM;
    // The newest lines, while it is being written.
    const shown = isCut ? (isOpen ? lines.slice(-LINES_IN_CHAT) : lines.slice(0, LINES_IN_CHAT)).join('\n') : content;
    const id = isOpen ? '' : remember(name, content);
    return [
        '<div class="code-block-canvas"><div class="code-block-toolbar">',
        `<span class="code-block-lang">${escapeHtml(name === 'text' ? 'code' : name)}</span>`,
        isOpen ? '</div>' : `<button type="button" class="code-block-button" data-act="copy" data-code-id="${id}">Copy</button><button type="button" class="code-block-button" data-act="canvas" data-code-id="${id}">Open in Canvas</button></div>`,
        `<pre class="code-block-preview" tabindex="0"><code class="language-${name.replace(/[^a-z0-9_-]/g, '')}">${escapeHtml(shown)}</code></pre>`,
        isCut && !isOpen ? `<div class="code-block-hint">First ${LINES_IN_CHAT} of ${lines.length} lines. Canvas has the rest.</div>` : '',
        '</div>'
    ].join('');
}

/** Says for a moment what the press did. */
function say(button: HTMLElement, text: string, label: string): void {
    button.textContent = text;
    setTimeout(() => { button.textContent = label; }, 1500);
}

async function act(button: HTMLButtonElement): Promise<void> {
    const block = blocks.get(button.dataset.codeId || '');
    if (!block) return;
    if (button.dataset.act === 'copy') {
        await navigator.clipboard.writeText(block.content).then(() => say(button, 'Copied', 'Copy'), () => say(button, 'Could not copy', 'Copy'));
        return;
    }
    button.disabled = true;
    try {
        const { pushToCanvas } = await import('./canvas.js');
        await pushToCanvas(block.content, block.language === 'html' ? { type: 'html' } : { type: 'code', language: block.language });
        say(button, 'In Canvas', 'Open in Canvas');
    } catch (err: any) {
        console.warn('[Chat] Could not open the code in the canvas:', err?.message || err);
        say(button, 'Could not open', 'Open in Canvas');
    } finally {
        button.disabled = false;
    }
}

/** Makes the buttons of every code block in one list of messages work. */
export function bindCodeBlocks(list: HTMLElement): void {
    if (boundLists.has(list)) return;
    boundLists.add(list);
    list.addEventListener('click', (event) => {
        const button = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('.code-block-button') : null;
        if (!button) return;
        event.preventDefault();
        void act(button);
    });
}
