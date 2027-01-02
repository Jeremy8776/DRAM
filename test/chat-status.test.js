/** The state of a chat, the order of the list, the questions in each chat, and when a notification is shown. */
import assert from 'node:assert/strict';
import { register } from 'node:module';
import test from 'node:test';

import { Node } from './helpers/fake-page.mjs';

register('./helpers/app-paths.mjs', import.meta.url);
const notices = [];
const unseen = [];
const answers = [];
const listeners = new Map();
let hasFocus = true;
Object.assign(globalThis.window, {
    addEventListener: (name, listener) => listeners.set(name, [...(listeners.get(name) || []), listener]),
    dispatchEvent: (event) => (listeners.get(event.type) || []).forEach((listener) => listener(event)),
    dram: {
        chats: {
            ...Object.fromEntries(['saveMessages', 'rename', 'setTabs', 'remove'].map((name) => [name, async () => { }])),
            setUnseen: async (id, isUnseen) => { unseen.push([id, isUnseen]); },
            notify: async (id, news) => { notices.push([id, news]); }, clearNotice: async (id) => { notices.push([id, 'clear']); }
        },
        socket: { send() { } }, storage: { get: async () => null },
        util: { respondPrompt: async ({ requestId, value, cancelled }) => { answers.push([requestId, value, cancelled]); } }
    }
});
globalThis.document.hasFocus = () => hasFocus;
globalThis.CustomEvent ??= class { constructor(type, options) { Object.assign(this, { type }, options); } };

const { hasFailed, hasWorkingAgent, sortByNeed, statusOf } = await import('../runtime/renderer/modules/chat-status.js');
const { elements } = await import('../runtime/renderer/modules/elements.js');
const { state } = await import('../runtime/renderer/modules/state.js');
const { addMessageTo } = await import('../runtime/renderer/modules/renderer.js');
const { handleChatEvent, trackRun } = await import('../runtime/renderer/modules/chat-handler.js');
const { beginTurn, endTurns } = await import('../runtime/renderer/modules/turns.js');
const { addQuestion, answerQuestion, questionOf, withdrawQuestion } = await import('../runtime/renderer/modules/questions.js');
const { removeTab, switchTab } = await import('../runtime/renderer/modules/tabs.js');
const { checkChats, initChatWatch, statusOfChat } = await import('../runtime/renderer/modules/chat-watch.js');

const settled = () => new Promise((resolve) => { setImmediate(resolve); });
const chat = (id) => ({ id, name: id, messages: [], sessionCost: 0, localProviderRequests: {}, localModelUsage: {} });
const text = (kind, content) => ({ state: kind, message: { role: 'assistant', content: [{ type: 'text', text: content }] } });
let count = 0;
function ask(sessionId) {
    const runId = `run-${++count}`;
    addMessageTo(sessionId, 'user', 'do it');
    trackRun(runId, sessionId);
    beginTurn({ requestId: `send-${count}`, runId, sessionId, agentName: 'Agent' });
    return (payload) => handleChatEvent({ sessionKey: sessionId, runId, ...payload });
}
const question = (sessionKey, requestId) => ({ requestId, sessionKey, kind: 'choice', title: 'May I?', message: '', choices: [] });

initChatWatch();
test.beforeEach(async () => {
    endTurns();
    hasFocus = true;
    elements.messages = new Node();
    elements.viewChatContainer = { classList: { contains: () => true } };
    Object.assign(state, { connected: true, sessions: [chat('a'), chat('b')], currentSessionId: 'a', sessionKey: 'a' });
    checkChats();
    await settled();
    notices.length = 0;
    unseen.length = 0;
    answers.length = 0;
});

test('a question comes before everything else, and work before what was there already', () => {
    const facts = (...names) => Object.fromEntries(['isAsked', 'isWorking', 'hasFailed', 'isUnseen'].map((name) => [name, names.includes(name)]));
    assert.equal(statusOf(facts('isAsked', 'isWorking', 'hasFailed', 'isUnseen')), 'blocked');
    assert.equal(statusOf(facts('isWorking', 'hasFailed', 'isUnseen')), 'working');
    assert.equal(statusOf(facts('hasFailed', 'isUnseen')), 'failed');
    assert.equal(statusOf(facts('isUnseen')), 'finished');
    assert.equal(statusOf(facts()), 'idle');
});

test('a chat has failed until something else is said, and remarks of DRAM do not count', () => {
    const failed = { role: 'assistant', meta: { failed: true } };
    assert.equal(hasFailed([]), false);
    assert.equal(hasFailed([failed, { role: 'note' }]), true);
    assert.equal(hasFailed([failed, { role: 'user' }]), false);
    assert.equal(hasFailed([failed, { role: 'assistant', meta: {} }]), false);
});

test('the list is sorted by need, and keeps the order of the tabs for the same state', () => {
    const chats = ['idle 1', 'working 1', 'finished 1', 'blocked 1', 'failed 1', 'blocked 2', 'idle 2'].map((id) => ({ id, status: id.split(' ')[0] }));
    assert.deepEqual(sortByNeed(chats).map(({ id }) => id), ['blocked 1', 'blocked 2', 'failed 1', 'finished 1', 'working 1', 'idle 1', 'idle 2']);
});

test('a reply in another chat is news until the user looks at it', async () => {
    const reply = ask('b');
    await settled();
    assert.equal(statusOfChat('b'), 'working');
    reply(text('delta', 'do'));
    reply(text('final', 'done'));
    await settled();
    assert.equal(statusOfChat('b'), 'finished');
    assert.deepEqual(notices, [['b', 'finished']]);
    switchTab('b');
    await settled();
    assert.equal(statusOfChat('b'), 'idle');
    assert.deepEqual(notices, [['b', 'finished'], ['b', 'clear']]);
});

test('finished and not seen is saved once, and taken back when the user looks', async () => {
    const reply = ask('b');
    await settled();
    assert.deepEqual(unseen, []);
    reply(text('final', 'done'));
    await settled();
    checkChats();
    assert.deepEqual(unseen, [['b', true]]);
    switchTab('b');
    await settled();
    assert.deepEqual(unseen, [['b', true], ['b', false]]);
});

test('a chat that opens as not seen is in the list as finished, and that is not news', async () => {
    state.sessions.push({ ...chat('c'), isUnseen: true, isSavedUnseen: true });
    checkChats();
    assert.equal(statusOfChat('c'), 'finished');
    assert.deepEqual([notices, unseen], [[], []]);
});

test('an error stays when the user has seen it, and counts as one change', async () => {
    ask('b')({ state: 'error', errorMessage: 'it broke' });
    await settled();
    assert.deepEqual(notices, [['b', 'failed']]);
    switchTab('b');
    await settled();
    assert.equal(statusOfChat('b'), 'failed');
});

test('the chat on screen gives no notification, unless another window is in front', async () => {
    const first = ask('a');
    await settled();
    first(text('final', 'done'));
    await settled();
    assert.equal(statusOfChat('a'), 'idle');
    const second = ask('a');
    await settled();
    hasFocus = false;
    second({ state: 'error', errorMessage: 'it broke' });
    await settled();
    assert.deepEqual(notices, [['a', 'failed']]);
    hasFocus = true;
    window.dispatchEvent(new CustomEvent('focus'));
    await settled();
    assert.equal(statusOfChat('a'), 'failed');
    assert.deepEqual(notices.at(-1), ['a', 'clear']);
});

test('a turn that the user stopped is not news', async () => {
    const reply = ask('b');
    await settled();
    reply({ state: 'aborted' });
    await settled();
    assert.equal(statusOfChat('b'), 'idle');
    assert.deepEqual(notices, []);
});

test('two chats ask at once, and each keeps its own question', async () => {
    ask('a');
    ask('b');
    addQuestion(question('a', 'q-a'));
    addQuestion(question('b', 'q-b'));
    await settled();
    assert.deepEqual([statusOfChat('a'), statusOfChat('b')], ['blocked', 'blocked']);
    assert.deepEqual(notices, [['b', 'blocked']]);
    answerQuestion('q-b', 'once');
    await settled();
    assert.deepEqual([statusOfChat('a'), statusOfChat('b')], ['blocked', 'working']);
    assert.equal(withdrawQuestion('q-a'), true);
    answerQuestion('q-a', 'once');
    assert.deepEqual(answers, [['q-b', 'once', false]], 'a withdrawn question cannot be answered');
});

test('closing a chat answers its question with no, and so does asking in a closed chat', async () => {
    addQuestion(question('b', 'q-b'));
    await settled();
    removeTab('b');
    await settled();
    addQuestion(question('b', 'late'));
    assert.equal(questionOf('b'), undefined);
    assert.deepEqual(answers, [['q-b', null, true], ['late', null, true]]);
    assert.deepEqual(notices, [['b', 'blocked'], ['b', 'clear']]);
});

test('a chat works for as long as one of its subagents does', () => {
    const chat = (state) => [{ role: 'user' }, { role: 'assistant', parts: [{ type: 'text', text: 'x' }, { type: 'agent', id: 'a', title: '', state, parts: [] }] }, { role: 'assistant', parts: undefined }];
    assert.deepEqual(['running', 'requires_action', 'idle', 'unknown', ''].map((state) => hasWorkingAgent(chat(state))), [true, true, false, false, false]);
});
