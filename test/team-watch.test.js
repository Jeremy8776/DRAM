/** What the chats of a team tell the user, who looks at something else: the lead for the whole, and a worker only when it is stuck. */
import assert from 'node:assert/strict';
import { register } from 'node:module';
import test from 'node:test';

import { Node } from './helpers/fake-page.mjs';

register('./helpers/app-paths.mjs', import.meta.url);
const notices = [];
const tabs = [];
const listeners = new Map();
const nothing = async () => { };
let tell;
Object.assign(globalThis.window, {
    addEventListener: (name, listener) => listeners.set(name, [...(listeners.get(name) || []), listener]),
    dispatchEvent: (event) => (listeners.get(event.type) || []).forEach((listener) => listener(event)),
    dram: {
        teams: { list: async () => [], onChanged: (listener) => { tell = listener; }, onMessage() { } },
        chats: {
            saveMessages: nothing, rename: nothing, remove: nothing, setUnseen: nothing, clearNotice: nothing,
            setTabs: async (ids) => { tabs.push(ids); }, notify: async (id, news) => { notices.push([id, news]); }
        },
        socket: { send() { } }, storage: { get: async () => null }, util: { respondPrompt: nothing }
    }
});
globalThis.document.hasFocus = () => true;
globalThis.CustomEvent ??= class { constructor(type, options) { Object.assign(this, { type }, options); } };

const { elements } = await import('../runtime/renderer/modules/elements.js');
const { state } = await import('../runtime/renderer/modules/state.js');
const { saveTabs } = await import('../runtime/renderer/modules/chats.js');
const { initTeams, setBoard } = await import('../runtime/renderer/modules/teams.js');
const { checkChats, initChatWatch, statusOfChat } = await import('../runtime/renderer/modules/chat-watch.js');

const settled = () => new Promise((resolve) => { setImmediate(resolve); });
const chat = (id, more = {}) => ({ id, name: id, messages: [], sessionCost: 0, localProviderRequests: {}, localModelUsage: {}, ...more });
const team = (phase, at, more = {}) => ({ id: 'lead', goal: 'x', workers: ['one'], limit: 1, hasReview: false, isBrought: false, problem: '', phase, tasks: [{ id: '1', title: 'Doors', state: at, chatId: 'hand', tries: ['old'], after: [], ...more }] });
const news = async (...args) => { tell(team(...args)); await settled(); };

await initTeams();
initChatWatch();
test.beforeEach(async () => {
    elements.messages = new Node();
    elements.viewChatContainer = { classList: { contains: () => true } };
    Object.assign(state, { connected: true, sessions: ['a', 'lead', 'hand', 'old'].map((id) => chat(id)), currentSessionId: 'a', sessionKey: 'a' });
    setBoard(null);
    await news('running', 'working');
    checkChats();
    notices.length = 0;
});

test('a worker that is stuck is news, and one that is done is not', async () => {
    assert.equal(statusOfChat('lead'), 'working', 'the lead stands for its team');
    await news('running', 'stuck');
    assert.deepEqual([statusOfChat('hand'), statusOfChat('old'), statusOfChat('lead')], ['blocked', 'idle', 'idle']);
    assert.deepEqual(notices, [['hand', 'blocked']]);
    state.sessions.find(({ id }) => id === 'hand').isUnseen = true;
    await news('running', 'joining');
    await news('running', 'done');
    assert.equal(statusOfChat('hand'), 'idle');
    assert.equal(notices.length, 1);
});

test('the end of a team is news once, also without a last word of its lead', async () => {
    await news('done', 'done');
    assert.equal(statusOfChat('lead'), 'finished');
    assert.deepEqual(notices, [['lead', 'finished']]);
    await news('done', 'done');
    assert.equal(notices.length, 1);
});

test('the board shows the workers, so they give no notification while it is open', async () => {
    setBoard('lead');
    await news('running', 'stuck');
    assert.equal(statusOfChat('hand'), 'blocked', 'it still counts');
    assert.deepEqual(notices, []);
});

test('the chats of done tasks and earlier tries are not opened again at the next start', async () => {
    saveTabs();
    assert.deepEqual(tabs.at(-1), ['a', 'lead', 'hand']);
    await news('running', 'done');
    saveTabs();
    assert.deepEqual(tabs.at(-1), ['a', 'lead']);
    state.currentSessionId = 'hand';
    saveTabs();
    assert.deepEqual(tabs.at(-1), ['a', 'lead', 'hand'], 'the one on screen is');
});
