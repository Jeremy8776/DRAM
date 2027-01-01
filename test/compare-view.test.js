/** Two chats on screen at once: each one is drawn in its own place, and one message goes to both. */
import assert from 'node:assert/strict';
import { register } from 'node:module';
import test from 'node:test';

import { Node } from './helpers/fake-page.mjs';

register('./helpers/app-paths.mjs', import.meta.url);
const sent = [];
Object.assign(globalThis.window, { dram: { socket: { send: (frame) => sent.push(frame) }, util: {}, storage: { get: async () => null } }, dispatchEvent() { } });
globalThis.CustomEvent ??= class { };

const places = {};
document.getElementById = (id) => places[id] ?? null;

const { elements } = await import('../runtime/renderer/modules/elements.js');
const { state } = await import('../runtime/renderer/modules/state.js');
const { addMessageTo } = await import('../runtime/renderer/modules/renderer.js');
const { handleChatEvent, trackRun } = await import('../runtime/renderer/modules/chat-handler.js');
const { beginTurn, endTurns, workedFor } = await import('../runtime/renderer/modules/turns.js');
const { setEngines } = await import('../runtime/renderer/modules/chat-engines.js');
const { sendMessage } = await import('../runtime/renderer/modules/socket.js');
const { removeTab, switchTab } = await import('../runtime/renderer/modules/tabs.js');
const { arrange, isShown, placesFor, shownSides } = await import('../runtime/renderer/modules/panes.js');
const { chatsToTell, setTellsBoth, sideName, tellsBoth } = await import('../runtime/renderer/modules/pairs.js');
const { initCompareHeads } = await import('../runtime/renderer/components/compare-heads.js');
const { COMPARE_NOTES, durationText, factsText, otherSideQuestion, sideStatus } = await import('../runtime/renderer/modules/compare-text.js');

const chat = (id, more = {}) => ({ id, name: id, messages: [], sessionCost: 0, localProviderRequests: {}, localModelUsage: {}, ...more });
const [left, right] = [new Node(), new Node()];
const drawn = (list) => list.children.map(({ className }) => (className.includes('typing') ? 'typing' : className.replace('message ', '')));
const final = (content) => ({ state: 'final', message: { role: 'assistant', content: [{ type: 'text', text: content }] } });

test.beforeEach(() => {
    endTurns();
    sent.length = 0;
    for (const list of [left, right]) { list.children = []; list.replaceChildren = () => { list.children = []; }; }
    Object.assign(places, { panes: new Node(), 'message-container': left, 'message-container-right': right });
    setEngines([{ id: 'one', name: 'ONE' }, { id: 'two', name: 'TWO' }], 'one');
    Object.assign(state, {
        connected: true, attachments: [], currentSessionId: 'c', sessionKey: 'c',
        sessions: [chat('l', { engineId: 'one', pair: { with: 'r', side: 'left' } }), chat('r', { engineId: 'two', pair: { with: 'l', side: 'right' } }), chat('c')]
    });
    setTellsBoth('l', true);
    switchTab('c');
});

test('the two sides are shown together, and another chat alone', () => {
    addMessageTo('l', 'user', 'hello');
    addMessageTo('r', 'user', 'hello');
    addMessageTo('r', 'assistant', 'hi');
    assert.deepEqual([shownSides(), isShown('l'), drawn(left)], [null, false, []]);
    switchTab('r');
    assert.deepEqual(shownSides(), { left: 'l', right: 'r' });
    assert.deepEqual([drawn(left), drawn(right)], [['user'], ['user', 'assistant']]);
    assert.equal(elements.messages, right);
    switchTab('c');
    assert.deepEqual([shownSides(), drawn(left), drawn(right), elements.messages === left], [null, [], [], true]);
});

test('going to the other side draws nothing again', () => {
    addMessageTo('l', 'user', 'hello');
    switchTab('l');
    const [before] = left.children;
    switchTab('r');
    assert.equal(left.children[0], before);
    assert.equal(elements.messages, right);
    assert.equal(arrange(), false);
});

test('the side in use is open in a narrow window, and so is a chat on its own', () => {
    const inUse = {};
    const pane = (side) => Object.defineProperty(new Node(), 'classList', { value: { toggle: (_name, isOn) => { inUse[side] = isOn; } } });
    Object.assign(places, { 'pane-left': pane('left'), 'pane-right': pane('right') });
    for (const [id, expected] of [['l', { left: true, right: false }], ['r', { left: false, right: true }], ['c', { left: true, right: false }]]) {
        switchTab(id);
        assert.deepEqual(inUse, expected, id);
    }
    delete places['pane-left'];
    delete places['pane-right'];
});

test('a press in a side changes the chat only when it ends, and the keyboard at once', () => {
    const on = {};
    places['pane-right'] = Object.assign(new Node(), { addEventListener: (type, run) => { on[type] = run; } });
    initCompareHeads();
    switchTab('l');
    const focus = (hasRing) => on.focusin({ target: { matches: () => hasRing } });
    focus(false);
    assert.deepEqual([Object.keys(on).sort(), state.currentSessionId], [['click', 'focusin'], 'l']);
    on.click();
    assert.equal(state.currentSessionId, 'r');
    switchTab('l');
    focus(true);
    assert.equal(state.currentSessionId, 'r');
    delete places['pane-right'];
});

test('each side waits, answers and fails in its own place', () => {
    switchTab('l');
    for (const id of ['l', 'r']) {
        trackRun(`run-${id}`, id);
        beginTurn({ requestId: `send-${id}`, runId: `run-${id}`, sessionId: id, agentName: id });
    }
    assert.deepEqual([drawn(left), drawn(right)], [['typing'], ['typing']]);
    handleChatEvent({ sessionKey: 'r', runId: 'run-r', ...final('done') });
    assert.deepEqual([drawn(left), drawn(right)], [['typing'], ['assistant']]);
    handleChatEvent({ sessionKey: 'l', runId: 'run-l', state: 'error', errorMessage: 'it broke' });
    assert.deepEqual([drawn(left), drawn(right)], [['assistant'], ['assistant']]);
    assert.ok(workedFor('r') > 0);
    assert.equal(workedFor('c'), null);
});

test('one message goes to both, unless the user wants only one to have it', async () => {
    const send = async (words) => {
        sent.length = 0;
        elements.messageInput = { value: words, style: {} };
        await sendMessage();
        return sent.filter(({ method }) => method === 'chat.send').map(({ params }) => [params.sessionKey, params.message]);
    };
    switchTab('r');
    assert.deepEqual(await send('mend it'), [['r', 'mend it'], ['l', 'mend it']]);
    const runs = new Set(sent.filter(({ method }) => method === 'chat.send').map(({ params }) => params.idempotencyKey));
    assert.equal(runs.size, 2);
    setTellsBoth('r', false);
    assert.deepEqual([tellsBoth('l'), chatsToTell('l')], [false, ['l']]);
    assert.deepEqual(await send('only you'), [['r', 'only you']]);
    switchTab('c');
    assert.deepEqual(await send('alone'), [['c', 'alone']]);
});

test('closing one side gives the other one the screen', () => {
    Object.assign(window.dram, { chats: { setTabs: async () => { }, remove: async () => { } }, checks: { stop: async () => { } } });
    switchTab('l');
    removeTab('r');
    assert.deepEqual([state.currentSessionId, shownSides()], ['l', null]);
    state.sessions.push(chat('r', { engineId: 'two', pair: { with: 'l', side: 'right' } }));
    switchTab('r');
    removeTab('r');
    assert.equal(state.currentSessionId, 'l', 'not the tab beside it');
    delete window.dram.chats;
});

test('a row about a chat is above the message box for one chat, and under each list for two', () => {
    for (const name of ['row', 'row-left', 'row-right']) places[name] = name;
    assert.deepEqual(placesFor('row'), [['row', 'c'], ['row-left', null], ['row-right', null]]);
    switchTab('l');
    assert.deepEqual(placesFor('row'), [['row', null], ['row-left', 'l'], ['row-right', 'r']]);
});

test('the same agent on both sides gets a number', () => {
    assert.deepEqual([sideName('l'), sideName('r'), sideName('c')], ['ONE', 'TWO', 'ONE']);
    state.sessions[1].engineId = 'one';
    assert.deepEqual([sideName('l'), sideName('r')], ['ONE 1', 'ONE 2']);
});

test('the words say what came out, and nothing that DRAM does not know', () => {
    const work = (files, more = {}) => ({ files, commits: 0, outOfReach: [], ...more });
    const file = (state) => ({ path: 'a', kind: 'changed', added: 2, removed: 1, state });
    assert.equal(factsText({ workedMs: 72_000, tokens: 12_345, work: work([file('undone'), file('later'), file('as-left')]), hasChanged: true }), '2 files changed, +4 -2 · 1 min 12 s · 12,345 tokens');
    assert.equal(factsText({ workedMs: null, tokens: null, work: work([]), hasChanged: false }), 'no file changed');
    assert.equal(factsText({ workedMs: null, tokens: null, work: work([]), hasChanged: true }), 'the project has every change');
    assert.equal(factsText({ workedMs: null, tokens: null, work: null, hasChanged: true }), '');
    assert.deepEqual([400, 59_400, 60_000, 3_725_000].map(durationText), ['1 s', '59 s', '1 min 0 s', '1 h 2 min']);
    assert.deepEqual([sideStatus('idle', false), sideStatus('finished', true), sideStatus('blocked', true)], ['Ready', 'Finished', 'Waits for your answer']);
    assert.match(COMPARE_NOTES.join(' '), /not a sandbox/);
    assert.match(otherSideQuestion('ONE', 'TWO', true).lead, /work of ONE is in the project now.*TWO will be gone for good if you delete it/);
    assert.doesNotMatch(otherSideQuestion('ONE', 'TWO', false).lead, /in the project now/);
});
