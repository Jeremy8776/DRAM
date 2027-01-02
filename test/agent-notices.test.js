/** What an agent's program tells the user beside the conversation: the line in the chat, and what it must not change. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { register } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { Node } from './helpers/fake-page.mjs';
import { createChatFiles } from '../runtime/main/engine/backends/chat-files.js';
import { makeBrief } from '../runtime/main/handover/brief.js';
import { noticeFrames } from '../runtime/main/engine/backends/acp-notice.js';

register('./helpers/app-paths.mjs', import.meta.url);
const saved = [];
Object.assign(globalThis.window, {
    dram: { socket: { send() { } }, util: {}, storage: { get: async () => null }, chats: { saveMessages: async (id, messages) => { saved.push(messages); }, rename: async () => { } } },
    dispatchEvent() { }
});
globalThis.CustomEvent ??= class { };

const { elements } = await import('../runtime/renderer/modules/elements.js');
const { state } = await import('../runtime/renderer/modules/state.js');
const { addMessageTo } = await import('../runtime/renderer/modules/renderer.js');
const { hasFailed } = await import('../runtime/renderer/modules/chat-status.js');
const { handleAgentEvent } = await import('../runtime/renderer/modules/chat-handler.js');

const read = (update) => noticeFrames('a', 'Fake', update).map(({ payload }) => payload);
const tell = (title, extra = {}) => read({ severity: 'warning', title, ...extra }).forEach(handleAgentEvent);
const messages = () => state.sessions[0].messages;
const lines = () => elements.messages.children.map(({ className, innerHTML }) => [className, innerHTML.replace(/<[^>]+>/g, '')]);

test.beforeEach(() => {
    elements.messages = new Node();
    Object.assign(state, { sessions: [{ id: 'a', name: 'a', messages: [] }, { id: 'b', name: 'b', messages: [] }], currentSessionId: 'a', sessionKey: 'a' });
});

test('a notice is read as plain text that says who sent it', () => {
    const [{ sessionKey, stream, data }] = read({ severity: 'error', title: ' Out of\nspace\u202e ', description: 'Free some.' });
    assert.deepEqual([sessionKey, stream, data], ['a', 'notice', { from: 'Fake', severity: 'error', title: 'Out of space', description: 'Free some.' }]);
    assert.deepEqual(read({ severity: 'info', title: 'x', description: null })[0].data.description, '');
    assert.equal(read({ severity: 'info', title: 'x'.repeat(5000) })[0].data.title.length, 200);
    for (const broken of [{ severity: 'info' }, { severity: 'info', title: '  ' }, { title: 7 }]) assert.deepEqual(read(broken), []);
});

test('the chat shows a small line, and nothing in it becomes markup', () => {
    tell('The **server** is gone', { description: '<img src=x onerror=alert(1)>' });
    tell('Odd', { severity: 'constructor' });
    const [first, second] = elements.messages.children;
    assert.equal(first.className, 'message notice warning');
    assert.match(first.innerHTML, /Warning from Fake<\/span> The \*\*server\*\* is gone/);
    assert.match(first.innerHTML, /&lt;img src=x/);
    assert.deepEqual([second.className, second.innerHTML.includes('Notice from Fake')], ['message notice info', true]);
});

test('the same notice counts up, until something else is said', () => {
    tell('Slow');
    tell('Other');
    tell('Slow');
    assert.deepEqual(messages().map(({ content, meta }) => [content, meta.count]), [['Slow', 2], ['Other', 1]]);
    addMessageTo('a', 'assistant', 'Hello');
    tell('Slow');
    assert.equal(messages().length, 4);
    assert.equal(lines().length, 4);
});

test('a notice is saved with how often it came, no agent is told, and even an error does not make the chat fail', async (t) => {
    addMessageTo('a', 'user', 'Hi');
    addMessageTo('a', 'note', 'A remark of DRAM');
    tell('Broken', { severity: 'error' });
    tell('Broken', { severity: 'error' });
    assert.equal(hasFailed(messages()), false);
    await new Promise((resolve) => setTimeout(resolve, 20));
    const broken = { role: 'notice', content: 'Broken', notice: { from: 'Fake', severity: 'error', title: 'Broken', description: '', count: 2 } };
    assert.deepEqual(saved.at(-1).slice(1), [{ role: 'note', content: 'A remark of DRAM' }, broken]);

    const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'dram-notices-'));
    t.after(() => fs.rm(folder, { recursive: true, force: true }));
    const files = createChatFiles(folder);
    await files.save('a', [...saved.at(-1), { role: 'notice', content: 'By hand', notice: { from: 7, count: 'many' } }]);
    const back = await files.load('a');
    assert.deepEqual(back.slice(2), [broken, { role: 'notice', content: 'By hand', notice: { from: '', severity: '', title: 'By hand', description: '', count: 1 } }]);
    const { text } = makeBrief('continue', { messages: back.map((each) => ({ ...each, chatId: 'a' })), files: [], isReported: false, check: {}, leftOut: [] });
    assert.ok(text.includes('> Hi') && !/Broken|By hand|remark of DRAM/.test(text));
});

test('a notice for another chat waits there, and one for a chat that is not open goes nowhere', () => {
    handleAgentEvent({ ...read({ severity: 'info', title: 'Over there' })[0], sessionKey: 'b' });
    assert.deepEqual([messages().length, state.sessions[1].messages.length, elements.messages.children.length], [0, 1, 0]);
    handleAgentEvent({ ...read({ severity: 'info', title: 'Nowhere' })[0], sessionKey: 'gone' });
    assert.deepEqual(state.sessions.map((session) => session.messages.length), [0, 1]);
});
