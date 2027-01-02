/** The user's keys: who gets one, and that its value goes into that agent's program and nowhere else. Made-up keys only. */
import assert from 'node:assert/strict';
import { register } from 'node:module';
import test from 'node:test';

import './helpers/fake-page.mjs';
import { AgentKeys, GRANTS_KEY } from '../runtime/main/brain/agent-keys.js';
import { BackendRegistry } from '../runtime/main/engine/backends/backend-registry.js';
import { registerKeyHandlers } from '../runtime/main/ipc/keys.js';
import { holderText, keyText, othersText } from '../runtime/renderer/components/settings/keys.js';
import { setup, textOf } from './helpers/acp-chat.mjs';

register(`data:text/javascript,${encodeURIComponent("export const resolve = (name, context, next) => (name === 'electron' ? { url: 'data:text/javascript,export const app = {}; export const dialog = {};', shortCircuit: true } : next(name, context));")}`);
const { registerStorageHandlers } = await import('../runtime/main/ipc/storage.js');

const VALUE = 'made-up-"key"\\0001';
const OTHER = 'made-up-key-0002';

function keyRoom({ answer = 'give', values = { MAPS: VALUE }, engines = [{ id: 'one', name: 'One', isRunning: false }, { id: 'two', name: 'Two', isRunning: false }], ask } = {}) {
    const state = {};
    const asked = [];
    const room = { state, asked, values, engines, answer, saves: true };
    const secrets = {
        get: (name) => values[name] ?? null, names: () => Object.keys(values), canKeep: () => true,
        set: async (name, value) => { values[name] = value; return true; },
        replace: async (name) => { values[name] = OTHER; return true; },
        forget: async (name) => delete values[name]
    };
    room.keys = new AgentKeys({
        stateManager: { get: (key) => state[key], set: async (key, value) => { if (room.saves) state[key] = value; return room.saves; } },
        secrets, engines: () => room.engines,
        ask: ask ?? (async (question) => { asked.push(question); return room.answer; })
    });
    const handlers = {};
    const restarted = [];
    registerKeyHandlers({ handle: (name, run) => { handlers[name.slice(5)] = (...args) => run({}, ...args); } }, {
        secrets, agentKeys: room.keys,
        servers: { describe: async () => ({ file: '', mistake: null, servers: [], usedSecrets: { MAPS: ['web'], LATER: ['web'] } }) },
        agents: () => room.engines.map(({ id, name }) => ({ id, name })), others: () => ['Gate'],
        restart: async (id) => { restarted.push(id); }
    });
    return Object.assign(room, { handlers, restarted });
}

test('an agent gets a key after a yes that names the key, the agent and the variable, and no other agent gets it', async () => {
    const { keys, asked, state } = keyRoom();
    assert.deepEqual(keys.take('one'), {});
    assert.equal(await keys.give('MAPS', 'one', 'MAPS_API_KEY'), true);
    assert.match(asked[0].title, /MAPS to One/);
    assert.equal(asked[0].detail, 'Key: MAPS\nAgent: One\nVariable: MAPS_API_KEY');
    assert.deepEqual([keys.take('one'), keys.take('two')], [{ MAPS_API_KEY: VALUE }, {}]);
    assert.ok(!JSON.stringify([state, asked]).includes('made-up'), 'what is saved and asked has no value');
});

test('without a yes, or when it cannot be saved, nothing changes', async () => {
    const room = keyRoom();
    for (const answer of ['no', null]) {
        room.answer = answer;
        assert.equal(await room.keys.give('MAPS', 'one', 'MAPS_API_KEY'), false);
    }
    room.answer = 'give';
    room.saves = false;
    await assert.rejects(room.keys.give('MAPS', 'one', 'MAPS_API_KEY'), /nothing changed/);
    assert.deepEqual(room.keys.take('one'), {});
});

test('a variable that could change how a program runs is refused before the question', async () => {
    const { keys, asked } = keyRoom({ values: { MAPS: VALUE, MORE: OTHER } });
    for (const name of ['PATH', 'NODE_OPTIONS', 'LD_PRELOAD', 'A KEY', 'KEY=1', '', '1_KEY', '__proto__']) await assert.rejects(keys.give('MAPS', 'one', name), /name of the variable/, name);
    await assert.rejects(keys.give('NONE', 'one', 'A_KEY'), /no key/);
    await assert.rejects(keys.give('MAPS', 'gate', 'A_KEY'), /does not take keys/);
    assert.equal(asked.length, 0);
    await keys.give('MAPS', 'one', 'A_KEY');
    await assert.rejects(keys.give('MORE', 'one', 'a_key'), /has the key MAPS in A_KEY already/);
});

test('a key that goes while the question is open is not given', async () => {
    const room = keyRoom({ ask: async () => { delete room.values.MAPS; return 'give'; } });
    await assert.rejects(room.keys.give('MAPS', 'one', 'MAPS_API_KEY'), /not there any more/);
    assert.equal(room.state[GRANTS_KEY], undefined);
});

test('a deleted key and a removed agent take the yes with them', async () => {
    const { keys, handlers, values } = keyRoom();
    await keys.give('MAPS', 'one', 'MAPS_API_KEY');
    await keys.give('MAPS', 'two', 'MAPS_API_KEY');
    await keys.forgetAgent('two');
    assert.deepEqual(keys.take('two'), {});
    await handlers.forget('MAPS');
    assert.deepEqual(values, {});
    await handlers.add('MAPS', OTHER);
    assert.deepEqual(keys.take('one'), {}, 'a new key with the same name goes to nobody');
});

test('an agent that runs must start again after a change, and only then', async () => {
    const room = keyRoom({ engines: [{ id: 'one', name: 'One', isRunning: true }] });
    const state = () => room.keys.holders('MAPS').map(({ needsRestart }) => needsRestart);
    room.keys.take('one');
    await room.keys.give('MAPS', 'one', 'MAPS_API_KEY');
    assert.deepEqual(state(), [true]);
    room.keys.take('one');
    assert.deepEqual(state(), [false]);
    await room.handlers.replace('MAPS');
    assert.deepEqual(state(), [true]);
    room.engines[0].isRunning = false;
    assert.deepEqual(state(), [false]);
});

test('Settings gets names and never a value', async () => {
    const { handlers, keys, restarted } = keyRoom();
    await handlers.give('MAPS', 'one', ' MAPS_API_KEY ');
    await handlers.add(' NEW_KEY ', ` ${OTHER} `);
    keys.take('one');
    const list = await handlers.list();
    assert.ok(!JSON.stringify(list).includes('made-up'));
    assert.deepEqual(list.keys, [
        { name: 'LATER', isSaved: false, usedBy: ['web'], givenTo: [] },
        { name: 'MAPS', isSaved: true, usedBy: ['web'], givenTo: [{ engineId: 'one', name: 'One', variable: 'MAPS_API_KEY', needsRestart: false }] },
        { name: 'NEW_KEY', isSaved: true, usedBy: [], givenTo: [] }
    ]);
    assert.deepEqual([list.agents.map(({ id }) => id), list.others, list.canKeep], [['one', 'two'], ['Gate'], true]);
    await handlers.takeBack('MAPS', 'one', 'MAPS_API_KEY');
    assert.deepEqual(keys.take('one'), {});
    await handlers.restart('one');
    assert.deepEqual(restarted, ['one']);
});

test('a key with a bad name or value is refused, and its value is not in the error', async () => {
    const { handlers, values } = keyRoom();
    for (const name of ['a.b', '__proto__', '', 'a b', 7]) await assert.rejects(handlers.add(name, OTHER));
    for (const value of ['', '  ', `${OTHER}\nmore`, 7]) await assert.rejects(handlers.add('NEW', value), (err) => !err.message.includes('made-up'));
    await assert.rejects(handlers.add('MAPS', OTHER), /already/);
    assert.deepEqual(values, { MAPS: VALUE });
});

test('the program gets the key, and what it says about it reaches nobody', async (t) => {
    const room = keyRoom({ engines: [{ id: 'fake', name: 'Fake', isRunning: false }] });
    await room.keys.give('MAPS', 'fake', 'MAPS_API_KEY');
    const logged = [];
    const { chat, sent, request } = setup(t, {
        takeKeys: () => room.keys.take('fake'), hideKeys: (text) => room.keys.hide(text), debugLog: (...args) => logged.push(...args)
    });
    assert.equal(textOf(await chat('variable MAPS_API_KEY')), `${VALUE.length} characters: (key)`);
    assert.match(textOf(await chat('variable-pieces MAPS_API_KEY')), /\(key\)$/);
    assert.match(textOf(await chat('variable NOT_GIVEN')), /^0 characters/);
    const history = await request('chat.history', { sessionKey: 'main' });
    const failed = await chat('variable-crash MAPS_API_KEY');
    assert.equal(failed.state, 'error');
    for (const text of [VALUE, JSON.stringify(VALUE).slice(1, -1)]) assert.ok(!JSON.stringify([sent, history, logged, failed]).includes(JSON.stringify(text).slice(1, -1)));
});

test('an agent at work is not stopped for a new key, and one that is not running is left alone', async (t) => {
    const registry = new BackendRegistry();
    const { backend, post, end, until, chats, request } = setup(t);
    registry.registerEngine(backend);
    await registry.restartEngine('fake');
    assert.equal(backend.isConnected(), false);
    await post('wait');
    await until(() => chats('wait').length > 0);
    await assert.rejects(registry.restartEngine('fake'), /is at work/);
    await request('chat.abort', { sessionKey: 'main', runId: 'wait' });
    await end('wait');
    await new Promise((resolve) => setTimeout(resolve, 50));
    await registry.restartEngine('fake');
    assert.equal(backend.isConnected(), true);
});

test('the interface cannot write a yes for itself', async () => {
    const handlers = {};
    const written = [];
    registerStorageHandlers({ handle: (name, run) => { handlers[name] = (...args) => run({}, ...args); } }, {
        get: () => undefined, set: async (key) => { written.push(key); return true; }, delete: async (key) => { written.push(key); return true; }
    }, null, () => { });
    for (const key of [GRANTS_KEY, `${GRANTS_KEY}.0`, 'toolApprovals', 'folderApprovals.a', 'addedAgents.x', 'secrets.MAPS', 'interface', 'interface.panels.a']) {
        assert.equal(await handlers['storage:set'](key, []), false, key);
        assert.equal(await handlers['storage:delete'](key), false, key);
    }
    assert.equal(await handlers['storage:set']('interface.chatSound', 'on'), true);
    assert.deepEqual(written, ['interface.chatSound']);
});

test('what a row says', () => {
    assert.equal(keyText({ isSaved: true, usedBy: [], givenTo: [] }), 'Saved, encrypted · Nobody gets it');
    assert.equal(keyText({ isSaved: false, usedBy: ['a', 'b'], givenTo: [] }), 'Not saved. DRAM asks for it when a chat needs it · Used by the tool servers a, b');
    assert.equal(keyText({ isSaved: true, usedBy: [], givenTo: [{}] }), 'Saved, encrypted');
    assert.equal(holderText({ variable: 'A_KEY', needsRestart: true }), 'Gets it as A_KEY, when it starts again');
    assert.deepEqual([othersText([]), othersText(['A']), othersText(['A', 'B'])], ['', 'A keeps its own keys.', 'A, B keep their own keys.']);
});
