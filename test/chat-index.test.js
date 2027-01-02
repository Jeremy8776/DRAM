/** The saved list of chats, and its channels to the interface. Real files in a temporary folder. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { ChatIndex, importChats } from '../runtime/main/chats/chat-index.js';
import { BackendRegistry } from '../runtime/main/engine/backends/backend-registry.js';
import { createChatFiles } from '../runtime/main/engine/backends/chat-files.js';
import { createImageFiles } from '../runtime/main/engine/backends/image-files.js';
import { registerChatHandlers } from '../runtime/main/ipc/chats.js';

async function folder(t) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dram-chats-'));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    return root;
}

function fakeEngine(id) {
    const requests = [];
    return { id, name: id.toUpperCase(), ...(id === 'a' ? { getCapabilities: () => ({ usesFolder: true }) } : {}), requests, stopped: 0, initialize: async () => { }, async shutdown() { this.stopped += 1; },
        executeRequest: async (request, onUpdate) => { requests.push([request.method, request.params]); onUpdate(true, {}); } };
}

/** What DRAM has after a start with this folder. */
function open(root) {
    const index = new ChatIndex(path.join(root, 'index.json'));
    const registry = new BackendRegistry();
    const engines = ['a', 'b'].map(fakeEngine);
    engines.forEach((engine) => registry.registerEngine(engine));
    registry.selectEngine('a');
    registry.useChats({
        engineOf: (id) => index.get(id)?.engineId ?? null,
        enginesInUse: () => index.tabs.open.map((id) => index.get(id)?.engineId).filter(Boolean),
        settle: (id, engineId) => { if (index.get(id)?.engineId === null) index.change(id, { engineId }); }
    });
    const handlers = new Map();
    const sent = [];
    const cleared = [];
    registerChatHandlers({ handle: (channel, handler) => handlers.set(channel, handler) }, { sendToRenderer: (...args) => sent.push(args) }, () => { }, {
        index, registry, messages: createChatFiles(path.join(root, 'messages')), images: createImageFiles(path.join(root, 'images')), getDefaultFolder: async () => root, moving: new Set()
    }, { show() { }, clear: (id) => cleared.push(id) });
    return { index, registry, engines, sent, cleared, invoke: (channel, ...args) => handlers.get(`chats:${channel}`)({}, ...args) };
}

const say = (role, content, extra = {}) => ({ role, content, ...extra });

test('chats, their messages and the open tabs are there after a restart', async (t) => {
    const root = await folder(t);
    const first = open(root);
    assert.equal(first.index.isNew, true);
    await first.invoke('create', 'one', 'New chat');
    await first.invoke('create', 'two', 'New chat');
    await first.invoke('rename', 'two', 'Fix the door');
    await first.invoke('place', 'two', { engineId: 'b', folder: root });
    await first.invoke('saveMessages', 'two', [say('user', 'hello'), say('note', 'by DRAM'), say('assistant', 'hi')]);
    await first.invoke('setTabs', ['two', 'one', 'two', 'unknown'], 'two');

    const second = open(root);
    assert.equal(second.index.isNew, false);
    const saved = await second.invoke('list');
    assert.deepEqual([saved.open, saved.active, saved.problem], [['two', 'one'], 'two', null]);
    const { createdAt, updatedAt, ...two } = saved.chats.find(({ id }) => id === 'two');
    assert.ok(createdAt <= updatedAt);
    assert.deepEqual(two, { id: 'two', title: 'Fix the door', engineId: 'b', folder: root, started: true });
    assert.deepEqual(saved.engines[0], { id: 'a', name: 'A', canReview: false, takesKeys: false, usesFolder: true, sharesChats: false, listsChats: false, readsImages: null, usesDramModel: false, sendsInfo: false, tools: 'none', rules: 'none', skills: 'none', memory: 'none', pages: [] });
    assert.deepEqual(saved.engines[1], { id: 'b', name: 'B', canReview: false, takesKeys: false, usesFolder: false, sharesChats: false, listsChats: false, readsImages: null, usesDramModel: false, sendsInfo: false, tools: 'none', rules: 'none', skills: 'none', memory: 'none', pages: [] });
    assert.deepEqual(await second.invoke('getMessages', 'two'), [say('user', 'hello'), say('note', 'by DRAM'), say('assistant', 'hi')]);
    assert.deepEqual(await second.invoke('getMessages', 'one'), []);
});

test('a damaged list is kept aside and reported', async (t) => {
    const root = await folder(t);
    for (const text of ['{"chats": [', '{"chats": [{"id": 1}]}']) {
        await fs.writeFile(path.join(root, 'index.json'), text);
        const { index } = open(root);
        assert.deepEqual(index.list(), []);
        assert.equal(index.isNew, false);
        const [aside] = index.problem.match(/index-damaged-\d+\.json/);
        assert.equal(await fs.readFile(path.join(root, aside), 'utf8'), text);
    }
});

test('the first run takes over the chats that agents already have', async (t) => {
    const root = await folder(t);
    const { index } = open(root);
    importChats(index, { a: { main: 's1', 'session-5': 's2' }, b: { main: 's3' } }, 'a');
    assert.deepEqual(index.list().map(({ id, engineId, started }) => [id, engineId, started]), [['main', 'a', true], ['session-5', 'a', true]]);
    assert.deepEqual(index.tabs, { open: ['main'], active: 'main' });
});

test('without earlier chats, the first one is new and gets its name from the first message', async (t) => {
    const { index } = open(await folder(t));
    importChats(index, {}, 'a');
    assert.deepEqual(index.list().map(({ id, title, engineId, started }) => [id, title, engineId, started]), [['main', 'New chat', null, false]]);
});

test('the agent and folder can change until the agent has answered, and again after a clear', async (t) => {
    const root = await folder(t);
    const { index, engines: [a], sent, invoke } = open(root);
    await invoke('create', 'one', 'New chat');
    await invoke('place', 'one', { engineId: 'a' });
    assert.deepEqual(sent.at(-1)[1].engineId, 'a');
    await invoke('saveMessages', 'one', [say('user', 'hello'), say('assistant', 'It broke', { failed: true })]);
    await invoke('place', 'one', { engineId: 'b' });
    assert.deepEqual(a.requests, [['sessions.reset', { key: 'one' }]], 'the agent that is left forgets the chat');
    await invoke('saveMessages', 'one', [say('user', 'hello'), say('assistant', 'hi')]);
    await assert.rejects(invoke('place', 'one', { folder: root }), /has started/);
    await invoke('saveMessages', 'one', []);
    await invoke('place', 'one', { folder: root });
    assert.equal(index.get('one').folder, root);
});

test('wrong requests change nothing', async (t) => {
    const root = await folder(t);
    const { index, invoke } = open(root);
    await invoke('create', 'one', 'New chat');
    await assert.rejects(invoke('create', '../x', 'New chat'), /Invalid chat id/);
    await assert.rejects(invoke('place', 'one', { engineId: 'missing' }), /Unknown engine/);
    await assert.rejects(invoke('place', 'one', { folder: 'relative' }), /does not exist/);
    await assert.rejects(invoke('place', 'one', { folder: path.join(root, 'missing') }), /does not exist/);
    await assert.rejects(invoke('getMessages', 'missing'), /does not have this chat/);
    await assert.rejects(invoke('saveMessages', 'one', [{ role: 'system', content: 'x' }]), /not chat messages/);
    assert.deepEqual([index.list().length, index.get('one').engineId, index.get('one').folder], [1, null, null]);
});

test('deleting a chat removes what was said, and deleting it twice is no error', async (t) => {
    const root = await folder(t);
    const { index, engines: [, b], cleared, invoke } = open(root);
    await invoke('create', 'one', 'New chat');
    await invoke('place', 'one', { engineId: 'b' });
    await invoke('saveMessages', 'one', [say('user', 'hello')]);
    await invoke('remove', 'one');
    await invoke('remove', 'one');
    assert.deepEqual(index.list(), []);
    assert.deepEqual(await fs.readdir(path.join(root, 'messages')), []);
    assert.deepEqual(b.requests, [['sessions.reset', { key: 'one' }]]);
    assert.deepEqual(cleared, ['one'], 'its notification goes too');
});

test('the images of a chat are kept until it is cleared or deleted, and its words can be searched', async (t) => {
    const root = await folder(t);
    const { invoke } = open(root);
    const PNG = 'data:image/png;base64,QUJD';
    const kept = () => fs.readdir(path.join(root, 'images')).catch(() => []);
    await invoke('create', 'one', 'New chat');
    const name = await invoke('keepImage', 'one', PNG);
    await invoke('saveMessages', 'one', [say('user', 'a red door', { images: 1, imageFiles: [name] })]);
    const { invoke: later } = open(root);
    assert.equal(await later('readImage', 'one', (await later('getMessages', 'one'))[0].imageFiles[0]), PNG);
    assert.deepEqual(await later('search', 'door red'), [{ id: 'one', words: 'a red door' }]);
    await assert.rejects(later('search', 7), /expected string/);
    await assert.rejects(later('keepImage', 'missing', PNG), /does not have this chat/);
    await later('saveMessages', 'one', []);
    assert.deepEqual(await kept(), []);
    await later('keepImage', 'one', PNG);
    await later('remove', 'one');
    assert.deepEqual(await kept(), []);
});

test('each chat reaches its own agent, and a switch stops only an agent that no open chat uses', async (t) => {
    const root = await folder(t);
    const { index, registry, engines: [a, b], invoke } = open(root);
    for (const id of ['one', 'two']) await invoke('create', id, 'New chat');
    await invoke('setTabs', ['one', 'two'], 'one');
    const send = (sessionKey) => registry.executeRequest({ method: 'chat.send', params: { sessionKey } }, () => { });
    await send('one');
    assert.equal(index.get('one').engineId, 'a', 'the first message fixes the agent');

    await registry.switchEngine('b');
    assert.equal(a.stopped, 0, 'chat one still uses it');
    await send('one');
    await send('two');
    assert.deepEqual([a.requests.length, b.requests.length], [2, 1]);
    assert.deepEqual(registry.getUsedEngines().map(({ id }) => id).sort(), ['a', 'b'], 'both are stopped when DRAM closes');

    await invoke('setTabs', ['two'], 'two');
    await registry.releaseUnused();
    assert.deepEqual([a.stopped, b.stopped], [1, 0]);

    index.change('one', { engineId: 'removed' });
    await assert.rejects(send('one'), /which DRAM no longer has/);
});

test('a chat that finished and was not seen is marked until the user looks, also after a restart', async (t) => {
    const root = await folder(t);
    const first = open(root);
    await first.invoke('create', 'one', 'New chat');
    first.sent.length = 0;
    await first.invoke('setUnseen', 'one', true);
    await first.invoke('setUnseen', 'one', true);
    assert.equal(first.sent.length, 1, 'the same again is no change');
    const second = open(root);
    assert.equal(second.index.get('one').isUnseen, true);
    await second.invoke('setUnseen', 'one', false);
    assert.equal('isUnseen' in open(root).index.get('one'), false);
    await assert.rejects(second.invoke('setUnseen', 'gone', true), /does not have this chat/);
});

test("the agent's title names its own chat, and no chat that moved to another agent", async (t) => {
    const { index, sent, invoke } = open(await folder(t));
    await invoke('create', 'one', 'First words');
    index.nameByEngine('one', 'a', 'Too early');
    index.change('one', { engineId: 'a' });
    index.nameByEngine('one', 'b', 'Wrong agent');
    assert.equal(index.get('one').title, 'First words');
    sent.length = 0;
    index.nameByEngine('one', 'a', 'Mend the door');
    index.nameByEngine('one', 'a', 'Mend the door');
    assert.deepEqual(sent.map(([channel, chat]) => [channel, chat.title]), [['chats:changed', 'Mend the door']]);
});
