/** The interface's side of saved chats: what it opens, what it saves, and whose connection it shows. */
import assert from 'node:assert/strict';
import { register } from 'node:module';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

import { Node } from './helpers/fake-page.mjs';

register('./helpers/app-paths.mjs', import.meta.url);

const calls = [];
const connects = [];
const frames = [];
const record = (name) => async (...args) => { calls.push([name, ...args]); };
const stored = { chats: [], open: [], active: null, engines: [{ id: 'a', name: 'Agent A' }, { id: 'b', name: 'Agent B', sharesChats: true }], defaultEngineId: 'a', defaultFolder: 'C:\\work', problem: null };
const messages = {};
let onChanged;
let onEngineChanged;
const listeners = new Map();
Object.assign(globalThis.window, {
    addEventListener: (name, listener) => listeners.set(name, [...(listeners.get(name) || []), listener]),
    dispatchEvent: (event) => (listeners.get(event.type) || []).forEach((listener) => listener(event)),
    dram: {
        chats: {
            list: async () => stored,
            getMessages: async (id) => { if (messages[id] instanceof Error) throw messages[id]; return messages[id] || []; },
            onChanged: (callback) => { onChanged = callback; },
            keepImage: async (id, image) => { calls.push(['keepImage', id, image]); if (image === 'data:bad') throw new Error('disk full'); return `${image.slice(5)}.png`; },
            readImage: async (_id, name) => { if (name === 'gone.png') throw new Error('not there'); return `data:${name}`; },
            ...Object.fromEntries(['create', 'rename', 'place', 'setTabs', 'remove', 'saveMessages'].map((name) => [name, record(name)]))
        },
        gateway: { onEngineChanged: (callback) => { onEngineChanged = callback; }, getConnection: async () => ({ url: 'ws://127.0.0.1:1', token: 'test' }) },
        socket: { send: (frame) => frames.push(frame), connect: (...args) => connects.push(args[2]) },
        storage: { get: async () => null, set: async () => true },
        util: {}
    }
});
globalThis.CustomEvent ??= class { constructor(type, options) { Object.assign(this, { type }, options); } };

const { elements } = await import('../runtime/renderer/modules/elements.js');
const { state } = await import('../runtime/renderer/modules/state.js');
const { addMessageTo } = await import('../runtime/renderer/modules/renderer.js');
const { handleAgentEvent, handleChatEvent } = await import('../runtime/renderer/modules/chat-handler.js');
const { beginTurn, endTurns, isWaiting } = await import('../runtime/renderer/modules/turns.js');
const { handleMessage } = await import('../runtime/renderer/modules/socket.js');
const { createNewTab, deleteTab, removeTab, switchTab } = await import('../runtime/renderer/modules/tabs.js');
const { readPictures } = await import('../runtime/renderer/modules/saved-images.js');
const { expectHistory, showHistory } = await import('../runtime/renderer/modules/chat-history.js');
const { loadChats, reopen } = await import('../runtime/renderer/modules/chats.js');
const { followChatOnScreen, handleConnectionStatus } = await import('../runtime/renderer/modules/listeners/gateway-listeners.js');

const chatRecord = (id, extra = {}) => ({ id, title: id, engineId: null, folder: null, started: false, createdAt: 1, updatedAt: 1, ...extra });
const session = (id) => state.sessions.find((each) => each.id === id);
const named = (name) => calls.filter(([each]) => each === name).map(([, ...args]) => args);
const settle = () => sleep(20);

test.beforeEach(async () => {
    endTurns();
    listeners.clear();
    elements.messages = new Node();
    Object.assign(stored, { chats: [chatRecord('one', { engineId: 'a', started: true }), chatRecord('two', { engineId: 'b', started: true }), chatRecord('three')], open: ['one', 'two'], active: 'two', problem: null });
    for (const key of Object.keys(messages)) delete messages[key];
    messages.one = [{ role: 'user', content: 'hello' }, { role: 'assistant', content: 'It broke', failed: true }];
    await loadChats();
    followChatOnScreen();
    Object.assign(state, { connected: false, connecting: false, isConnectionWanted: false });
    for (const list of [calls, connects, frames]) list.length = 0;
});

test('the tabs of last time open with their messages, and the same one is on screen', () => {
    assert.deepEqual(state.sessions.map(({ id }) => id), ['one', 'two']);
    assert.equal(state.sessionKey, 'two');
    assert.deepEqual(session('one').messages.map(({ role, content, meta }) => [role, content, Boolean(meta.failed)]), [['user', 'hello', false], ['assistant', 'It broke', true]]);
});

test('a chat that finished and was not seen is still so after a restart', async () => {
    stored.chats[0].isUnseen = true;
    await loadChats();
    assert.deepEqual(state.sessions.map(({ isUnseen }) => isUnseen), [true, false]);
});

test('with no open tab there is a new chat, and a chat asked for by name comes first', async () => {
    Object.assign(stored, { open: [], active: null });
    await loadChats();
    assert.equal(state.sessions.length, 1);
    assert.deepEqual(named('create'), [[state.sessionKey, 'New chat']]);
    await loadChats('three');
    assert.equal(state.sessionKey, 'three');
});

test('messages are saved together, with a name from the first one', async () => {
    createNewTab();
    const id = state.sessionKey;
    addMessageTo(id, 'note', 'a remark');
    await settle();
    assert.deepEqual(named('saveMessages'), [], 'a remark alone is no chat');
    addMessageTo(id, 'user', `  Mend   the door\nplease`);
    addMessageTo(id, 'assistant', 'No', { meta: { failed: true } });
    await settle();
    assert.deepEqual(named('saveMessages'), [[id, [{ role: 'note', content: 'a remark' }, { role: 'user', content: '  Mend   the door\nplease' }, { role: 'assistant', content: 'No', failed: true }]]]);
    assert.deepEqual(named('rename'), [[id, 'Mend the door']]);
});

test('the work in a reply is saved and comes back, and words alone are saved as before', async () => {
    const event = (stream, data) => handleAgentEvent({ stream, sessionKey: 'one', runId: 'r', data });
    event('tool', { toolCallId: 't', name: 'look', status: 'completed' });
    await settle();
    addMessageTo('one', 'assistant', 'Hi', { parts: [{ type: 'text', text: 'Hi' }] });
    await settle();
    const saved = named('saveMessages').at(-1)[1].slice(-2);
    const parts = [{ type: 'tool', id: 't', name: 'look', status: 'completed' }];
    assert.deepEqual(saved, [{ role: 'assistant', content: '', parts }, { role: 'assistant', content: 'Hi' }]);
    messages.one = saved;
    await loadChats();
    assert.deepEqual(session('one').messages.map((message) => message.parts), [parts, undefined]);
});

test('an image is saved once under its own name, after the words, and comes back without the mark', async () => {
    addMessageTo('one', 'user', '', { meta: { images: ['data:a', 'data:bad'] } });
    await settle();
    addMessageTo('one', 'assistant', 'Nice');
    await settle();
    const [first, second] = named('saveMessages').map(([, list]) => list[2]);
    assert.deepEqual(first, { role: 'user', content: '[image]', images: 2 });
    assert.deepEqual(second, { role: 'user', content: '[image]', images: 2, imageFiles: ['a.png'] });
    assert.deepEqual(named('keepImage'), [['one', 'data:a'], ['one', 'data:bad']], 'the next save does not send them again');

    messages.one = [second, { role: 'user', content: '[image]', images: 1 }];
    await loadChats();
    assert.deepEqual(session('one').messages.map(({ content }) => content), ['', '[image]'], 'without a saved image, the mark is all there is');
    addMessageTo('one', 'note', 'x');
    await settle();
    assert.deepEqual(named('saveMessages').at(-1)[1].slice(0, 2), messages.one);
});

test('an image is saved when its tab closes at once', async () => {
    addMessageTo('one', 'user', 'see', { meta: { images: ['data:a'] } });
    removeTab('one');
    await settle();
    assert.deepEqual(named('saveMessages').at(-1)[1].at(-1).imageFiles, ['a.png']);
});

test('a saved image is read when it is drawn, and one that is gone says so', async () => {
    Node.prototype.decode = async () => { };
    const whole = { imageFiles: ['a.png'] };
    assert.deepEqual((await readPictures('one', whole)).map(({ src }) => src), ['data:a.png']);
    assert.deepEqual(await readPictures('one', whole), [], 'the message has it now');
    const broken = { imageFiles: ['gone.png', 'a.png'] };
    const [missing, picture] = await readPictures('one', broken);
    assert.match(missing.innerHTML, /It was deleted, or DRAM cannot read it/);
    assert.deepEqual([picture.src, broken.images], ['data:a.png', undefined]);
});

test('what a turn used is saved with its reply, and counts again after a restart', async () => {
    const say = (runId, usage) => handleChatEvent({ sessionKey: 'one', runId, state: 'final', message: { role: 'assistant', content: [{ type: 'text', text: runId }] }, usage });
    say('r1', { inputTokens: 12, outputTokens: 3, cost: 0.5 });
    say('r2', null);
    await settle();
    const replies = named('saveMessages').at(-1)[1].slice(-2);
    assert.deepEqual(replies.map(({ usage }) => usage), [{ inputTokens: 12, outputTokens: 3, cost: 0.5 }, { inputTokens: null, outputTokens: null, cost: null }]);
    messages.one = replies;
    await loadChats();
    const { sessionInputTokens, sessionOutputTokens, sessionCost } = session('one');
    assert.deepEqual([sessionInputTokens, sessionOutputTokens, sessionCost], [12, 3, 0.5]);
});

test("an engine's history of words keeps DRAM's images and token counts", async () => {
    const usage = { inputTokens: 1, outputTokens: 2, cost: null };
    messages.two = [{ role: 'user', content: 'look', images: 1, imageFiles: ['a.png'] }, { role: 'assistant', content: 'look', usage }, { role: 'user', content: 'look' }];
    await loadChats();
    expectHistory();
    showHistory([{ role: 'user', content: 'look' }, { role: 'assistant', content: 'look' }, { role: 'user', content: 'look' }]);
    await settle();
    assert.deepEqual(named('saveMessages').at(-1)[1], messages.two);
});

test('a chat that could not be read is never saved over', async () => {
    messages.one = new Error('unreadable');
    await loadChats();
    addMessageTo('one', 'user', 'again');
    await settle();
    assert.equal(session('one').messages[0].role, 'note');
    assert.deepEqual(named('saveMessages'), []);
});

test('closing a tab keeps the chat, and only an empty chat is removed', async () => {
    createNewTab();
    const empty = state.sessionKey;
    removeTab(empty);
    removeTab('one');
    assert.deepEqual(named('remove'), [[empty]]);
    assert.deepEqual(named('setTabs').at(-1), [['two'], 'two']);
    assert.equal(await reopen('one'), true);
    assert.equal(session('one').messages.length, 2);
    assert.equal(await reopen('missing'), false);
});

test('deleting the only open chat leaves a new one', async () => {
    removeTab('one');
    await deleteTab('two');
    assert.equal(state.sessions.length, 1);
    assert.notEqual(state.sessionKey, 'two');
    assert.deepEqual(named('remove'), [['two']]);
});

test('an agent that stops ends only the turns of its own chats', async () => {
    Object.assign(state, { connected: true, isConnectionWanted: true });
    for (const id of ['one', 'two']) beginTurn({ requestId: `send-${id}`, runId: id, sessionId: id, agentName: 'Agent' });
    handleConnectionStatus('disconnected', 'a');
    await sleep(600);
    assert.deepEqual([isWaiting('one'), isWaiting('two'), state.connected], [false, true, true]);
    assert.match(session('one').messages.at(-1).content, /connection was lost/);
});

test('opening a chat with another agent connects to that agent, once the user wanted a connection', async () => {
    switchTab('one');
    await settle();
    assert.deepEqual(connects, []);
    Object.assign(state, { connected: true });
    switchTab('two');
    await settle();
    assert.deepEqual([connects, state.connected], [['two'], false]);
    handleMessage({ type: 'res', id: 'handshake', ok: true, engineId: 'a', payload: { type: 'hello-ok' } });
    assert.equal(state.connected, false, 'the other agent answered');
    handleMessage({ type: 'res', id: 'handshake', ok: true, engineId: 'b', payload: { type: 'hello-ok' } });
    assert.equal(state.connected, true);
});

test('a new default agent is used by chats that have none', async () => {
    await reopen('three');
    switchTab('three');
    state.connected = true;
    onEngineChanged({ engineId: 'b' });
    await settle();
    assert.deepEqual(connects, ['three']);
    onEngineChanged({ engineId: 'a' });
});

test('an agent is asked for the history only when DRAM does not have it', async () => {
    const asked = () => frames.map((frame) => (typeof frame === 'string' ? JSON.parse(frame) : frame)).filter(({ method }) => method === 'chat.history').map(({ params }) => params.sessionKey);
    const connectAs = (engineId) => handleMessage({ type: 'res', id: 'handshake', ok: true, engineId, payload: { type: 'hello-ok' } });
    switchTab('one');
    connectAs('a');
    assert.deepEqual(asked(), [], 'DRAM has the messages');
    createNewTab();
    connectAs('a');
    assert.deepEqual(asked(), [], 'nobody has any');
    messages.three = messages.one;
    await reopen('three');
    onChanged(chatRecord('three', { engineId: 'b', started: true }));
    switchTab('three');
    connectAs('b');
    assert.deepEqual(asked(), ['three'], 'others can write in this chat');
});

test("DRAM's remark about a chat is shown in that chat", () => {
    handleAgentEvent({ stream: 'note', sessionKey: 'one', data: { text: 'It starts again from here.' } });
    assert.deepEqual([session('one').messages.at(-1).role, session('one').messages.at(-1).content], ['note', 'It starts again from here.']);
    onChanged(chatRecord('one', { title: 'Renamed', engineId: 'a', started: true }));
    assert.equal(session('one').name, 'Renamed');
});
