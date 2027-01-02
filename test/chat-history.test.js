/** Saved messages arriving late, and the place of the typing indicator. */
import assert from 'node:assert/strict';
import test from 'node:test';

import { Node } from './helpers/fake-page.mjs';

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

test('a failure comes back with its reason, from the history or from what DRAM saved', () => {
    expectHistory();
    showHistory([{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'fetch failed', failed: true }]);
    assert.match(said()[1], /does not answer/);
    assert.equal(state.messages[1].meta.failed, true);
    state.messages = [];
    addMessage('user', 'hi');
    addMessage('assistant', 'DRAM saw it fail', false, { failed: true });
    state.messages.at(-1).meta = { failed: true };
    expectHistory();
    showHistory([{ role: 'user', content: 'hi' }]);
    assert.deepEqual(said(), ['hi', 'DRAM saw it fail']);
});
