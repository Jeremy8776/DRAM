/** Several chats at once: each one waits, fails, stops and keeps its messages on its own. */
import assert from 'node:assert/strict';
import { register } from 'node:module';
import test from 'node:test';

import { Node } from './helpers/fake-page.mjs';

register('./helpers/app-paths.mjs', import.meta.url);
const sent = [];
Object.assign(globalThis.window, { dram: { socket: { send: (frame) => sent.push(frame) }, util: {}, storage: { get: async () => null } }, dispatchEvent() { } });
globalThis.CustomEvent ??= class { };

const { elements } = await import('../runtime/renderer/modules/elements.js');
const { state } = await import('../runtime/renderer/modules/state.js');
const { addMessageTo } = await import('../runtime/renderer/modules/renderer.js');
const { handleChatEvent, trackRun } = await import('../runtime/renderer/modules/chat-handler.js');
const { beginTurn, confirmTurn, endTurns } = await import('../runtime/renderer/modules/turns.js');
const { cancelActiveRequest, handleMessage } = await import('../runtime/renderer/modules/socket.js');
const { removeTab, switchTab } = await import('../runtime/renderer/modules/tabs.js');

const chat = (id) => ({ id, name: id, messages: [], sessionCost: 0, localProviderRequests: {}, localModelUsage: {} });
const said = (id) => state.sessions.find((session) => session.id === id).messages.map(({ content }) => content);
const isWaiting = () => elements.messages.children.some(({ className }) => className.includes('typing'));
const event = (sessionKey, runId, payload) => handleChatEvent({ sessionKey, runId, ...payload });
const text = (state, content) => ({ state, message: { role: 'assistant', content: [{ type: 'text', text: content }] } });

let runs = 0;
/** What sending a message does, without the message box. */
function ask(sessionId, question) {
    const runId = `run-${++runs}`;
    addMessageTo(sessionId, 'user', question);
    trackRun(runId, sessionId);
    beginTurn({ requestId: `send-${question}`, runId, sessionId, agentName: 'Agent' });
    return runId;
}

test.beforeEach(() => {
    endTurns();
    sent.length = 0;
    elements.messages = new Node();
    Object.assign(state, { connected: true, sessions: [chat('a'), chat('b')], currentSessionId: 'a', sessionKey: 'a' });
});

test('opening another chat and coming back keeps the messages and the waiting', () => {
    ask('a', 'one');
    switchTab('b');
    assert.equal(isWaiting(), false);
    assert.deepEqual(said('a'), ['one']);
    switchTab('a');
    assert.deepEqual(said('a'), ['one']);
    assert.equal(elements.messages.children.length, 2);
    assert.equal(isWaiting(), true);
});

test('a reply or an error in one chat changes nothing in the other', () => {
    const inA = ask('a', 'one');
    const inB = ask('b', 'two');
    event('b', inB, text('delta', 'answer b'));
    event('b', inB, { state: 'error', errorMessage: 'it broke' });
    assert.equal(isWaiting(), true);
    assert.deepEqual(said('a'), ['one']);
    assert.equal(said('b').length, 3);
    event('a', inA, text('final', 'answer a'));
    assert.equal(isWaiting(), false);
    assert.deepEqual(said('a'), ['one', 'answer a']);
});

test('the reason an agent gives for a failure is shown as it is, and a raw gateway error is explained', () => {
    const errorMessage = 'This API key has expired. Create a new API key in the Console.';
    event('a', ask('a', 'one'), { state: 'error', errorMessage, isErrorWorded: true });
    assert.equal(said('a').at(-1), `**Failed:** ${errorMessage}`);
    event('b', ask('b', 'two'), { state: 'error', errorMessage: '401 Unauthorized' });
    assert.match(said('b').at(-1), /Access denied/);
});

test('a refused request is reported in the chat that sent it', () => {
    ask('b', 'two');
    handleMessage({ type: 'res', id: 'send-two', ok: false, error: { message: 'no' } });
    assert.deepEqual(said('a'), []);
    assert.equal(said('b').length, 2);
});

test('a second message does not split a reply that is still growing', () => {
    const first = ask('a', 'one');
    event('a', first, text('delta', 'Hel'));
    const second = ask('a', 'two');
    event('a', first, text('delta', 'lo'));
    event('a', first, text('final', 'Hello'));
    assert.equal(isWaiting(), true, 'the second one still runs');
    event('a', second, text('final', 'Bye'));
    assert.deepEqual(said('a'), ['one', 'Hello', 'two', 'Bye']);
    assert.equal(isWaiting(), false);
});

test('a long silence never ends a turn', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const run = ask('a', 'one');
    t.mock.timers.tick(2 * 60 * 60 * 1000);
    assert.equal(isWaiting(), true);
    assert.deepEqual(said('a'), ['one']);
    event('a', run, text('final', 'done at last'));
    assert.deepEqual(said('a'), ['one', 'done at last']);
    assert.equal(isWaiting(), false);
});

test('stop reaches only the chat on screen, and a late ending does not end the next turn', () => {
    const inA = ask('a', 'one');
    ask('b', 'two');
    cancelActiveRequest();
    assert.deepEqual(sent.map(({ method, params }) => [method, params]), [['chat.abort', { sessionKey: 'a' }]]);
    ask('a', 'three');
    event('a', inA, { state: 'final' });
    assert.equal(isWaiting(), true);
    switchTab('b');
    assert.equal(isWaiting(), true);
});

test('Stop reaches the agent while the chat on screen is still connecting', () => {
    ask('a', 'one');
    state.connected = false;
    cancelActiveRequest();
    assert.deepEqual(sent.map(({ method, params }) => [method, params]), [['chat.abort', { sessionKey: 'a' }]]);
});

test('an engine may use its own id for a run', () => {
    ask('a', 'one');
    confirmTurn('send-one', 'their-id');
    event('a', 'their-id', { state: 'aborted' });
    assert.equal(isWaiting(), false);
});

test('closing a chat stops its agent, and its late words go nowhere', () => {
    const inB = ask('b', 'two');
    removeTab('b');
    assert.deepEqual(sent.map(({ method, params }) => [method, params.sessionKey]), [['chat.abort', 'b']]);
    event('b', inB, text('delta', 'late'));
    event('b', inB, text('final', 'late words'));
    assert.deepEqual(said('a'), []);
});

test('a failure without a run ends the wait in the chat that it names, and only there', () => {
    ask('a', 'one');
    ask('b', 'two');
    handleChatEvent({ state: 'error', sessionKey: 'agent:main:b', errorMessage: "model 'small:1b' not found" });
    assert.match(said('b').at(-1), /small:1b is not installed/);
    assert.deepEqual(said('a'), ['one']);
    assert.equal(isWaiting(), true);
    switchTab('b');
    assert.equal(isWaiting(), false);
});

test('the same failure told again for each try is shown once, and a later answer still comes', () => {
    const run = ask('a', 'one');
    for (let i = 0; i < 4; i++) event('a', run, { state: 'error', errorMessage: 'fetch failed' });
    handleChatEvent({ state: 'error', sessionKey: 'a', errorMessage: 'fetch failed' });
    assert.equal(said('a').length, 2);
    assert.match(said('a')[1], /does not answer/);
    event('a', run, text('final', 'here after all'));
    assert.equal(said('a').at(-1), 'here after all');
    const next = ask('a', 'two');
    event('a', next, { state: 'error', errorMessage: 'fetch failed' });
    assert.equal(said('a').length, 5, 'the next message gets its own failure');
});
