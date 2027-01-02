/** A tiny stand-in for the page, with only what the chat code asks for. Import it before that code. */
import assert from 'node:assert/strict';

export class Node {
    constructor() { this.children = []; this.parentNode = null; this.className = ''; this.dataset = {}; this.style = {}; }
    get classList() { return { add() { }, remove() { }, contains: () => false, toggle() { } }; }
    /** escapeHtml writes text and reads it back as HTML. */
    set textContent(text) { this.innerHTML = String(text); }
    setAttribute() { }
    addEventListener() { }
    dispatchEvent() { }
    querySelector() { return null; }
    /** Understands only what renderer.ts asks for. */
    querySelectorAll(selector) {
        if (selector === ':scope > .system-label') return this.children.filter(({ className }) => className === 'system-label');
        assert.equal(selector, '.message:not(.typing)');
        return this.children.filter(({ className }) => /\bmessage\b/.test(className) && !/\btyping\b/.test(className));
    }
    appendChild(child) { return this.insertBefore(child, null); }
    insertBefore(child, before) {
        child.remove();
        this.children.splice(before ? this.children.indexOf(before) : this.children.length, 0, child);
        child.parentNode = this;
    }
    remove() {
        if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((each) => each !== this);
        this.parentNode = null;
    }
}
globalThis.window = new Node();
globalThis.localStorage = { getItem: () => null, setItem() { } };
globalThis.document = { createElement: () => new Node(), getElementById: () => null, querySelector: () => null, addEventListener() { }, body: new Node() };
