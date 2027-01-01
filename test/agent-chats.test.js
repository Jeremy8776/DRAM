/** Chats that an agent keeps itself: what is listed, and how one becomes a chat in DRAM. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { ChatIndex } from '../runtime/main/chats/chat-index.js';
import { canListSessions, listSessions } from '../runtime/main/engine/backends/acp-session-list.js';
import { BackendRegistry } from '../runtime/main/engine/backends/backend-registry.js';
import { registerChatHandlers } from '../runtime/main/ipc/chats.js';

const FOLDER = path.resolve('/work/project');
const entry = (sessionId, extra = {}) => ({ sessionId, cwd: FOLDER, ...extra });

function agent(pages) {
    const asked = [];
    return { asked, rpc: { request: async (method, params) => { asked.push([method, params]); return pages[params.cursor ?? 'first']; } } };
}

test('an agent is asked only when it can list chats and open one again', () => {
    const list = { list: {} };
    assert.equal(canListSessions({ loadSession: true, sessionCapabilities: list }), true);
    assert.equal(canListSessions({ sessionCapabilities: { ...list, resume: {} } }), true);
    assert.equal(canListSessions({ sessionCapabilities: list }), false);
    assert.equal(canListSessions({ loadSession: true }), false);
    assert.equal(canListSessions(undefined), false);
});

test('every page is read, the newest chat is first, and the ones DRAM has are left out', async () => {
    const { asked, rpc } = agent({
        first: { sessions: [entry('old', { updatedAt: '2026-12-01T10:00:00Z', title: ' Two\n lines ' }), entry('mine')], nextCursor: 'more' },
        more: { sessions: [entry('new', { updatedAt: '2027-01-01T10:00:00Z' }), entry('undated', { updatedAt: 'yesterday' })] }
    });
    assert.deepEqual(await listSessions(rpc, FOLDER, ['mine']), {
        hasMore: false,
        chats: [
            { id: 'new', title: '', updatedAt: Date.parse('2027-01-01T10:00:00Z') },
            { id: 'old', title: 'Two lines', updatedAt: Date.parse('2026-12-01T10:00:00Z') },
            { id: 'undated', title: '', updatedAt: null }
        ]
    });
    assert.deepEqual(asked, [['session/list', { cwd: FOLDER }], ['session/list', { cwd: FOLDER, cursor: 'more' }]]);
});

test('entries of another folder and broken ones are left out, and hidden characters are written out', async () => {
    const { rpc } = agent({ first: { sessions: [entry('other', { cwd: path.join(FOLDER, 'sub') }), entry('relative', { cwd: 'work' }), { cwd: FOLDER }, entry(7), null, entry('ok', { title: 'a\u202eb' })] } });
    assert.deepEqual((await listSessions(rpc, FOLDER, [])).chats.map(({ id, title }) => [id, title]), [['ok', 'a\\u202eb']]);
    assert.deepEqual(await listSessions(agent({ first: null }).rpc, FOLDER, []), { chats: [], hasMore: false });
});

test('an agent that never stops giving pages does not keep DRAM busy', async () => {
    const looping = agent({ first: { sessions: [entry('a')], nextCursor: 'x' }, x: { sessions: [], nextCursor: 'x' } });
    assert.equal((await listSessions(looping.rpc, FOLDER, [])).chats.length, 1);
    assert.equal(looping.asked.length, 2);
    let page = 0;
    const endless = { request: async () => ({ sessions: [entry(`s${page}`)], nextCursor: String(++page) }) };
    assert.equal((await listSessions(endless, FOLDER, [])).hasMore, true);
    assert.equal(page, 20);
});

async function setup(t, chats) {
    const folder = await fs.mkdtemp(path.join(tmpdir(), 'dram-own-chats-'));
    t.after(() => fs.rm(folder, { recursive: true, force: true }));
    const work = path.join(folder, 'work');
    await fs.mkdir(work);
    const index = new ChatIndex(path.join(folder, 'index.json'));
    const adopted = [];
    const registry = new BackendRegistry();
    registry.registerEngine({ id: 'agent', name: 'Agent', listOwnChats: async () => ({ chats, hasMore: false }), adoptChat: async (...args) => { adopted.push(args); return { tellsHistory: true }; } });
    registry.registerEngine({ id: 'plain', name: 'Plain' });
    registry.selectEngine('agent');
    registry.useChats({ engineOf: (id) => index.get(id)?.engineId ?? null, enginesInUse: () => [], settle: () => { } });
    const handlers = {};
    const notices = { show() { }, clear() { } };
    registerChatHandlers({ handle: (name, handler) => { handlers[name] = handler; } }, { sendToRenderer() { } }, () => { }, { index, messages: {}, registry, getDefaultFolder: async () => work, moving: new Set() }, notices);
    return { index, adopted, work, call: (name, ...args) => handlers[name](null, ...args) };
}

test('a chat from the list becomes a started chat in the same folder, once', async (t) => {
    const { index, adopted, work, call } = await setup(t, [{ id: 'own-1', title: 'Fix it', updatedAt: 1 }, { id: 'own-2', title: '', updatedAt: null }]);
    index.add({ id: 'here', title: 'Here' });
    assert.equal((await call('chats:listFromAgent', 'here')).folder, work);
    const { id, tellsHistory } = await call('chats:openFromAgent', 'own-1');
    assert.equal(tellsHistory, true);
    assert.deepEqual(adopted, [[id, 'own-1']]);
    const { title, engineId, folder, started } = index.get(id);
    assert.deepEqual({ title, engineId, folder, started }, { title: 'Fix it', engineId: 'agent', folder: work, started: true });
    await assert.rejects(call('chats:openFromAgent', 'own-1'), /not in the list/);
    await assert.rejects(call('chats:openFromAgent', 'unheard'), /not in the list/);
    assert.equal(index.get((await call('chats:openFromAgent', 'own-2')).id).title, 'New chat');
});

test('a folder that is gone and an engine without a list are said so', async (t) => {
    const { index, work, call } = await setup(t, []);
    index.add({ id: 'gone', title: 'Gone', folder: path.join(work, 'gone') });
    index.add({ id: 'plain', title: 'Plain', engineId: 'plain' });
    await assert.rejects(call('chats:listFromAgent', 'gone'), /folder does not exist/);
    await assert.rejects(call('chats:listFromAgent', 'plain'), /cannot list/);
});
