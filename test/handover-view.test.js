/** Handing work over in the interface: which agent it offers, what it sends, and what a review says in its chat. */
import assert from 'node:assert/strict';
import { register } from 'node:module';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

import { Node } from './helpers/fake-page.mjs';

register('./helpers/app-paths.mjs', import.meta.url);
const requests = [];
const saved = [];
const stored = { chats: [], open: ['a'], active: 'a', engines: [], defaultEngineId: null, defaultFolder: '/w', problem: null };
Object.assign(globalThis.window, {
    dispatchEvent() { },
    dram: {
        chats: { list: async () => stored, getMessages: async () => [{ role: 'user', content: '[image]', images: 2, byDram: 'brief' }], onChanged() { }, setTabs: async () => { }, rename: async () => { }, saveMessages: async (id, messages) => { saved.push([id, messages]); } },
        gateway: { onEngineChanged() { } },
        socket: { send: (request) => requests.push(request) }, storage: { get: async () => null }
    }
});
globalThis.CustomEvent ??= class { constructor(type, options) { Object.assign(this, { type }, options); } };

const { elements } = await import('../runtime/renderer/modules/elements.js');
const { state } = await import('../runtime/renderer/modules/state.js');
const { noteChanges } = await import('../runtime/renderer/modules/changes.js');
const { loadChats, rememberChat } = await import('../runtime/renderer/modules/chats.js');
const { addImageField } = await import('../runtime/renderer/components/handover-images.js');
const { agentRemark, findingsText, imageRemark, suggestAgent } = await import('../runtime/renderer/modules/handover-text.js');
const { sendText } = await import('../runtime/renderer/modules/send-text.js');
const { endTurns, isWaiting } = await import('../runtime/renderer/modules/turns.js');

const chat = (id, more = {}) => ({ id, name: id, messages: [], ...more });
const notes = (session) => session.messages.filter(({ role }) => role === 'note').map(({ content }) => content);
test.beforeEach(() => {
    elements.messages = new Node();
    Object.assign(state, { sessions: [chat('a'), chat('r', { from: { chatId: 'a', kind: 'review' } })], currentSessionId: 'a', sessionKey: 'a' });
    requests.length = 0;
});

test('another agent is offered first, and for a review only one that can be held back', () => {
    const agents = [{ id: 'mine', canReview: true, usesFolder: true }, { id: 'loose', canReview: false }, { id: 'other', canReview: true, usesFolder: true }];
    assert.equal(suggestAgent(agents, 'mine', 'continue'), 'other');
    assert.equal(suggestAgent(agents.slice(0, 2), 'mine', 'continue'), 'mine', 'one that does not work in the folder is never the first choice');
    assert.equal(suggestAgent([agents[1]], 'loose', 'continue'), 'loose');
    assert.deepEqual(agents.map((each) => agentRemark(each, 'mine', 'review')), [' (the same agent, in a new chat)', ' (DRAM cannot refuse its edits)', '']);
    assert.equal(agentRemark(agents[1], 'mine', 'fresh'), ' (does not work in this folder)');
    assert.equal(suggestAgent(agents, 'mine', 'review'), 'other');
    assert.equal(suggestAgent(agents.slice(0, 2), 'mine', 'review'), 'mine');
    assert.equal(suggestAgent([agents[1]], null, 'review'), null);
});

test('the agent gets the text as it was on screen, and the chat shows the same', () => {
    sendText('r', '  /as it is\n', 'brief');
    assert.equal(requests[0].params.message, '  /as it is\n');
    assert.equal(state.sessions[1].messages[0].content, '  /as it is\n');
    assert.equal(isWaiting('r'), true);
    // Its timer would keep this test alive.
    endTurns();
});

test('images go to the agent with the text, and are in the message that the chat shows', () => {
    const image = 'data:image/png;base64,QUJD';
    sendText('r', 'Go on', 'brief', { images: [image] });
    assert.deepEqual(requests[0].params.attachments, [{ type: 'image', fileName: 'image-1', mimeType: 'image/png', content: image }]);
    assert.deepEqual(state.sessions[1].messages[0].meta, { byDram: 'brief', images: [image] });
    endTurns();
});

test('each image can be left out, and stays out in another way of handing over', () => {
    /** Enough of an element to press a box. */
    class Element extends Node {
        addEventListener(type, run) { (this.on ??= {})[type] = run; }
        replaceChildren() { this.children = []; }
        press(isOn) { this.checked = isOn; this.on.change(); }
    }
    const { createElement } = document;
    document.createElement = () => new Element();
    try {
        let changes = 0;
        const form = new Element();
        const field = addImageField(form, () => { changes += 1; });
        const [place] = form.children;
        const all = place.children[0].children[0];
        const name = place.children[0].children[1].children[0];
        const boxes = () => place.children[1].children.map(({ children }) => children[0]);
        assert.equal(place.hidden, true);
        field.show(['a', 'b', 'c']);
        assert.deepEqual([place.hidden, all.checked, field.chosen()], [false, true, ['a', 'b', 'c']]);
        boxes()[1].press(false);
        assert.deepEqual([field.chosen(), all.checked, all.indeterminate, name.innerHTML, changes], [['a', 'c'], false, true, 'Send 2 of 3 images along', 1]);
        field.show(['b', 'c', 'b']);
        assert.deepEqual([field.chosen(), boxes().map(({ checked }) => checked)], [['c'], [false, true, false]]);
        all.press(true);
        assert.deepEqual([field.chosen(), all.indeterminate], [['b', 'c', 'b'], false]);
        field.remark({ text: 'No', isBlocked: true });
        assert.deepEqual([field.chosen(), all.disabled, all.checked, boxes()[0].disabled], [[], true, false, true]);
        field.remark(null);
        assert.deepEqual([field.chosen().length, all.disabled], [3, false], 'an agent that reads images gets them again');
        all.press(false);
        assert.deepEqual([field.chosen(), name.innerHTML], [[], 'Send 3 images along']);
    } finally {
        document.createElement = createElement;
    }
});

test('DRAM says when an agent or its model reads no images, and only the agent itself can rule them out', () => {
    const agent = { name: 'One', readsImages: null };
    const model = { modelName: 'M', supportsImages: false, source: 'heuristic' };
    assert.equal(imageRemark({ ...agent, readsImages: false }, null).isBlocked, true);
    assert.equal(imageRemark(agent, null), null);
    assert.equal(imageRemark({ ...agent, readsImages: true }, model), null);
    assert.equal(imageRemark(agent, { ...model, supportsImages: true }), null);
    assert.equal(imageRemark(agent, { ...model, source: 'none' }), null);
    assert.deepEqual(imageRemark(agent, model), { text: "One works with DRAM's model. As far as DRAM knows, M reads no images. Untick them, or choose another model first.", isBlocked: false });
    assert.match(imageRemark(agent, { ...model, source: 'default' }).text, /does not know if M reads images\./);
});

test('a review says when the folder changed, and a chat that is no review does not', () => {
    const [a, r] = state.sessions;
    noteChanges({ chatId: 'a', id: 't', files: 2 });
    assert.equal(notes(a).some((each) => each.includes('review')), false);
    noteChanges({ chatId: 'r', id: 't', files: 0 });
    assert.deepEqual(notes(r), []);
    r.messages.push({ role: 'assistant', runId: 't', content: 'Fine.' });
    noteChanges({ chatId: 'r', id: 't', files: 2 });
    assert.match(notes(r)[0], /^2 files changed in the folder during this review/);
    assert.equal(r.messages[0].changes.files, 2);
});

test('a review says once that DRAM cannot tell', () => {
    const [, r] = state.sessions;
    for (const id of ['t1', 't2']) noteChanges({ chatId: 'r', id, files: 0, problem: 'No git.' });
    assert.deepEqual(notes(r), ['DRAM cannot tell whether this review changed the folder. No git.']);
});

test('what DRAM wrote itself, and how many images there were, is still known after a restart', async () => {
    stored.chats = [{ id: 'a', title: 'A', engineId: null, folder: null, started: true, from: { chatId: 'x', kind: 'fresh' } }];
    await loadChats();
    assert.equal(state.sessions[0].from.kind, 'fresh');
    rememberChat('a');
    await sleep(20);
    assert.deepEqual(saved.at(-1), ['a', [{ role: 'user', content: '[image]', images: 2, byDram: 'brief' }]]);
});

test('findings never begin with the words of the agent, which could be a command', () => {
    assert.equal(findingsText('Two', ' /clear\n'), 'Two reviewed this work and found this:\n\n/clear');
});
