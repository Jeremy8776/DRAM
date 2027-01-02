/** The check in the interface: its words, its message in the chat, and the state of the chat meanwhile. */
import assert from 'node:assert/strict';
import { register } from 'node:module';
import test from 'node:test';

import { Node } from './helpers/fake-page.mjs';

register('./helpers/app-paths.mjs', import.meta.url);
const requests = [];
const stopped = [];
const notices = [];
const listeners = new Map();
Object.assign(globalThis.window, {
    addEventListener: (name, listener) => listeners.set(name, [...(listeners.get(name) || []), listener]),
    dispatchEvent: (event) => (listeners.get(event.type) || []).forEach((listener) => listener(event)),
    dram: {
        chats: {
            ...Object.fromEntries(['saveMessages', 'rename', 'setTabs', 'remove', 'clearNotice', 'setUnseen'].map((name) => [name, async () => { }])),
            notify: async (id, news) => { notices.push([id, news]); }
        },
        checks: { stop: async (id) => { stopped.push(id); } },
        socket: { send: (request) => requests.push(request) }, storage: { get: async () => null }
    }
});
globalThis.document.hasFocus = () => true;
globalThis.CustomEvent ??= class { constructor(type, options) { Object.assign(this, { type }, options); } };

const { checkTitle, readNames } = await import('../runtime/renderer/modules/check-text.js');
const { elements } = await import('../runtime/renderer/modules/elements.js');
const { state } = await import('../runtime/renderer/modules/state.js');
const { noteCheck, sendFailure } = await import('../runtime/renderer/modules/checks.js');
const { handleChatEvent } = await import('../runtime/renderer/modules/chat-handler.js');
const { isWaiting } = await import('../runtime/renderer/modules/turns.js');
const { removeTab } = await import('../runtime/renderer/modules/tabs.js');
const { checkChats, initChatWatch, statusOfChat } = await import('../runtime/renderer/modules/chat-watch.js');

const settled = () => new Promise((resolve) => { setImmediate(resolve); });
const chat = (id) => ({ id, name: id, messages: [], sessionCost: 0, localProviderRequests: {}, localModelUsage: {} });
const result = (phase, more = {}) => ({ phase, command: 'npm test', run: 1, runs: 3, output: '', why: '', canSend: false, ...more });
const note = async (chatId, phase, more) => {
    noteCheck({ chatId, check: null, result: phase && result(phase, more) });
    await settled();
};

initChatWatch();
test.beforeEach(async () => {
    elements.messages = new Node();
    elements.viewChatContainer = { classList: { contains: () => true } };
    Object.assign(state, { connected: true, sessions: [chat('a'), chat('b')], currentSessionId: 'a', sessionKey: 'a' });
    await note('a', null);
    await note('b', null);
    checkChats();
    for (const list of [requests, stopped, notices]) list.length = 0;
});

test('the words name the try only when there can be more than one', () => {
    assert.equal(checkTitle(result('running', { run: 2 })), 'Check running, try 2 of 3');
    assert.equal(checkTitle(result('passed', { runs: 1 })), 'Check passed');
    assert.equal(checkTitle(result('waiting')), '');
    assert.deepEqual(readNames(' test \n\n a b.js\r\n'), ['test', 'a b.js']);
});

test('a failure is a message in its own chat, and the reply belongs to it', async () => {
    sendFailure({ chatId: 'b', runId: 'check-1', text: 'It failed.' });
    const [, b] = state.sessions;
    assert.deepEqual(b.messages.map(({ role, content }) => [role, content]), [['user', 'It failed.']]);
    assert.deepEqual([requests[0].method, requests[0].params], ['chat.send', { sessionKey: 'b', message: 'It failed.', idempotencyKey: 'check-1' }]);
    assert.equal(isWaiting('b'), true);
    handleChatEvent({ sessionKey: 'b', runId: 'check-1', state: 'final', message: { role: 'assistant', content: [{ type: 'text', text: 'Mended.' }] } });
    assert.equal(isWaiting('b'), false);
    assert.equal(b.messages.at(-1).content, 'Mended.');
});

test('a failure for a chat that is closed is not sent', () => {
    sendFailure({ chatId: 'gone', runId: 'check-2', text: 'It failed.' });
    assert.deepEqual([requests, stopped], [[], ['gone']]);
});

test('a chat is finished only when its check is', async () => {
    await note('b', 'waiting');
    state.sessions[1].isUnseen = true;
    await note('b', 'running');
    assert.equal(statusOfChat('b'), 'working');
    assert.deepEqual(notices, []);
    await note('b', 'passed');
    assert.equal(statusOfChat('b'), 'finished');
    assert.deepEqual(notices, [['b', 'finished']]);
});

test('a check that failed for good needs the user, until it is closed', async () => {
    await note('b', 'running');
    await note('b', 'failed');
    assert.equal(statusOfChat('b'), 'failed');
    assert.deepEqual(notices, [['b', 'failed']]);
    await note('b', null);
    assert.equal(statusOfChat('b'), 'idle');
});

test('closing a tab stops its check', () => {
    removeTab('b');
    assert.deepEqual(stopped, ['b']);
});
