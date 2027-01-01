/** Saved messages arriving late, and the place of the typing indicator. Uses a tiny stand-in for the page. */
import assert from 'node:assert/strict';
import test from 'node:test';

class Node {
    constructor() { this.children = []; this.parentNode = null; this.className = ''; this.dataset = {}; this.style = {}; }
    get classList() { return { add() { }, remove() { } }; }
    /** escapeHtml writes text and reads it back as HTML. */
    set textContent(text) { this.innerHTML = String(text); }
    addEventListener() { }
    querySelector() { return null; }
    /** Understands only what renderer.ts asks for. */
    querySelectorAll(selector) {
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
globalThis.document = { createElement: () => new Node(), getElementById: () => null, querySelector: () => null, addEventListener() { }, body: new Node() };

const { elements } = await import('../runtime/renderer/modules/elements.js');
const { state } = await import('../runtime/renderer/modules/state.js');
const { addMessage, clearMessages, hideTypingIndicator, showTypingIndicator } = await import('../runtime/renderer/modules/renderer.js');
const { expectHistory, showHistory } = await import('../runtime/renderer/modules/chat-history.js');

const saved = [{ role: 'user', content: 'old question' }, { role: 'system', content: 'x' }, { role: 'assistant', content: [{ text: 'old ' }, { text: 'answer' }] }];
const said = () => state.messages.map(({ content }) => content);
/** What is on screen, in order: a message's id, or "typing". */
const screen = () => elements.messages.children.map(({ className, dataset }) => (className.includes('typing') ? 'typing' : dataset.id));
const ids = () => state.messages.map(({ id }) => id);

test.beforeEach(() => {
    elements.messages = new Node();
    state.sessionKey = 'main';
    state.messages = [];
    hideTypingIndicator();
});

test('the typing indicator, with its stop button, stays below the reply', () => {
    addMessage('user', 'hello');
    showTypingIndicator('Agent');
    addMessage('assistant', 'a long reply', true);
    assert.deepEqual(screen(), [...ids(), 'typing']);
});

test('a message sent while the history loads is kept, with its reply and stop button', () => {
    addMessage('assistant', 'stale');
    expectHistory();
    addMessage('user', 'new question');
    showTypingIndicator('Agent');
    const reply = addMessage('assistant', 'new ans', true);
    showHistory(saved);
    assert.deepEqual(said(), ['old question', 'old answer', 'new question', 'new ans']);
    assert.deepEqual(screen(), [...ids(), 'typing']);
    assert.equal(state.messages.at(-1), reply, 'the reply can go on streaming');
});

test('history replaces what was shown when nothing was sent since', () => {
    addMessage('user', 'stale');
    expectHistory();
    showHistory(saved);
    showHistory(saved);
    assert.deepEqual(said(), ['old question', 'old answer']);
});

test('history for a tab the user left is not put in another one', () => {
    expectHistory();
    state.sessionKey = 'other';
    addMessage('user', 'in the other tab');
    showHistory(saved);
    assert.deepEqual(said(), ['in the other tab']);
});

test('after a chat is cleared, the next message gets its typing indicator', () => {
    showTypingIndicator('Agent');
    clearMessages();
    assert.deepEqual(screen(), []);
    showTypingIndicator('Agent');
    assert.deepEqual(screen(), ['typing']);
});
