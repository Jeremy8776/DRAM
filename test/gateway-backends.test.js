/** Registry, switcher and adapter behaviour, without starting a real gateway. */
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';

import { BackendRegistry } from '../runtime/main/engine/backends/backend-registry.js';
import { OpenClawBackend } from '../runtime/main/engine/backends/openclaw-backend.js';
import { engineAtLaunch } from '../runtime/main/engine/backends/first-engine.js';
import { streamLines } from '../runtime/main/engine/backends/stream-lines.js';
import { registerGatewaySwitcherHandlers } from '../runtime/main/ipc/gateway-switcher.js';
import { StateManager } from '../runtime/main/state/state-manager.js';

const noop = () => { };

function fakeEngine(id, overrides = {}) {
    const calls = [];
    return {
        id, name: id.toUpperCase(), tier: 'standalone-daemon', calls,
        isAvailable: async () => true,
        initialize: async () => { calls.push('initialize'); },
        shutdown: async () => { calls.push('shutdown'); },
        isConnected: () => true,
        executeRequest: async (request, onUpdate) => onUpdate(true, { from: id, method: request.method }),
        getModels: async () => [],
        ...overrides
    };
}

function setup(...engines) {
    const registry = new BackendRegistry();
    engines.forEach((engine) => registry.registerEngine(engine));
    registry.selectEngine(engines[0].id);

    const handlers = new Map();
    const sent = [];
    const state = Object.assign(new EventEmitter(), {
        saved: {},
        async set(key, value) {
            this.saved[key] = value;
            this.emit('change', { key, value });
            return true;
        }
    });
    registerGatewaySwitcherHandlers(
        { handle: (channel, handler) => handlers.set(channel, handler) },
        state,
        { sendToRenderer: (...args) => sent.push(args) },
        noop,
        registry
    );
    return { registry, state, sent, invoke: (channel, ...args) => handlers.get(channel)({}, ...args) };
}

test('selecting an engine does not start it', () => {
    const a = fakeEngine('a');
    const { registry } = setup(a);
    assert.equal(registry.getCurrentEngineId(), 'a');
    assert.deepEqual(a.calls, []);
    assert.throws(() => registry.selectEngine('missing'), /Unknown gateway engine/);
});

test('before the user chooses there is no engine: requests are refused, nothing starts and nothing is stopped', async () => {
    const a = fakeEngine('a');
    const registry = new BackendRegistry();
    registry.registerEngine(a);
    registry.useChats({ engineOf: (id) => (id === 'mine' ? 'a' : null), enginesInUse: () => [], settle: () => assert.fail('the chat got an engine that nobody chose') });
    for (const request of [{ method: 'models.list' }, { method: 'chat.send', params: { sessionKey: 'new' } }]) await assert.rejects(registry.executeRequest(request, noop), /Choose an agent first/);
    assert.deepEqual([a.calls, registry.getUsedEngines(), registry.getCurrentEngineId()], [[], [], null]);
    await registry.executeRequest({ method: 'chat.history', params: { sessionKey: 'mine' } }, (ok) => assert.equal(ok, true));

    await registry.switchEngine('a');
    assert.deepEqual([a.calls, registry.getCurrentEngineId()], [['initialize'], 'a'], 'the one that DRAM used to start needs a real start too');
});

test('a new user has no engine until there is a choice, and someone who used DRAM before keeps theirs', () => {
    const at = (saved, isNewUser) => engineAtLaunch({ saved, hasEngine: (id) => id === 'a' || id === 'old', isNewUser, before: 'old' });
    assert.deepEqual([at(undefined, true), at('gone', true), at('a', true)], [null, null, 'a']);
    assert.deepEqual([at(undefined, false), at('gone', false), at('a', false)], ['old', 'old', 'a']);
});

test('only a start without any saved setting is a first start', async () => {
    const isNew = async (saved) => {
        const state = new StateManager({ getDataSnapshot: async () => saved }, null);
        await state.initialize();
        return state.isNew;
    };
    assert.deepEqual([await isNew({}), await isNew({ settings: { theme: 'x' } })], [true, false]);
});

test('getEngines returns resolved availability and survives an engine whose check throws', async () => {
    const { invoke } = setup(
        fakeEngine('a'),
        fakeEngine('b', { isAvailable: async () => { throw new Error('probe failed'); } })
    );
    const result = await invoke('gateway:getEngines');
    assert.deepEqual(result.engines, [
        { id: 'a', name: 'A', tier: 'standalone-daemon', isAvailable: true },
        { id: 'b', name: 'B', tier: 'standalone-daemon', isAvailable: false }
    ]);
});

test('switchEngine starts the new engine, stops the old one, saves and notifies once', async () => {
    const [a, b] = [fakeEngine('a'), fakeEngine('b')];
    const { registry, state, sent, invoke } = setup(a, b);
    assert.deepEqual(await invoke('gateway:switchEngine', 'b'), { success: true, engineId: 'b', saved: true });
    assert.deepEqual(a.calls, ['shutdown']);
    assert.deepEqual(b.calls, ['initialize']);
    assert.equal(state.saved['gateway.currentEngine'], 'b');
    assert.deepEqual(sent, [['gateway:engineChanged', { engineId: 'b' }]]);
    assert.equal((await invoke('gateway:getCurrentEngine')).engineId, 'b');
    await registry.executeRequest({ method: 'ping' }, (ok, data) => assert.deepEqual(data, { from: 'b', method: 'ping' }));
});

test('a failed or invalid switch keeps the old engine running and saves nothing', async () => {
    const a = fakeEngine('a');
    const b = fakeEngine('b', { initialize: async () => { throw new Error('port in use'); } });
    const { registry, state, sent, invoke } = setup(a, b);
    assert.deepEqual(await invoke('gateway:switchEngine', 'b'), { success: false, error: 'port in use' });
    assert.match((await invoke('gateway:switchEngine', 'missing')).error, /Unknown gateway engine/);
    assert.equal((await invoke('gateway:switchEngine', { id: 'a' })).success, false);
    assert.equal(registry.getCurrentEngineId(), 'a');
    assert.deepEqual(a.calls, []);
    assert.deepEqual(state.saved, {});
    assert.deepEqual(sent, []);
});

test('overlapping switches run in order and leave one engine running', async () => {
    const [a, b, c] = ['a', 'b', 'c'].map((id) => fakeEngine(id));
    const { registry } = setup(a, b, c);
    await Promise.all([registry.switchEngine('b'), registry.switchEngine('c')]);
    assert.equal(registry.getCurrentEngineId(), 'c');
    assert.deepEqual(b.calls, ['initialize', 'shutdown']);
    assert.deepEqual(c.calls, ['initialize']);
});

test('changing the saved setting switches the engine', async () => {
    const [a, b] = [fakeEngine('a'), fakeEngine('b')];
    const { registry, state } = setup(a, b);
    const changed = new Promise((resolve) => registry.once('engineChanged', resolve));
    await state.set('gateway.currentEngine', 'b');
    assert.equal(await changed, 'b');
});

test('OpenClaw still serves requests in config-only mode and passes failures on', async () => {
    const engine = {
        ws: { readyState: 1 }, configOnlyMode: true,
        handleRequest: async (request, respond) => {
            if (request.method === 'boom') throw new Error('engine failed');
            respond(true, { method: request.method });
        }
    };
    const backend = new OpenClawBackend(engine, noop);
    assert.equal(backend.isConnected(), false);
    assert.match(backend.getNotReadyReason(), /config-only/);
    const replies = [];
    await backend.executeRequest({ method: 'config.get' }, (ok, data) => replies.push([ok, data]));
    assert.deepEqual(replies, [[true, { method: 'config.get' }]]);
    await assert.rejects(backend.executeRequest({ method: 'boom' }, noop), /engine failed/);
    engine.configOnlyMode = false;
    assert.equal(backend.isConnected(), true);
});

test('OpenClaw hands over its config functions once, and only after it has started', async () => {
    const modules = { loadConfig: () => ({}), writeConfigFile: async () => { } };
    const calls = [];
    let fails = true;
    const engine = { modules, initialize: async () => { if (fails) throw new Error('no gateway'); } };
    const backend = new OpenClawBackend(engine, noop, { onFirstStart: (given) => calls.push(given) });
    await assert.rejects(backend.initialize(), /no gateway/);
    assert.deepEqual(calls, []);
    fails = false;
    await backend.initialize();
    await backend.initialize();
    assert.deepEqual(calls, [modules]);
    assert.equal((await backend.getConfigIo()).loadConfig, modules.loadConfig);
});

test('streamLines rejoins lines and characters split across chunks', async () => {
    const bytes = new TextEncoder().encode('{"t":"caf\u00e9"}\n\n{"t":2}');
    const chunks = Array.from(bytes, (byte) => Uint8Array.of(byte));
    const lines = [];
    for await (const line of streamLines((async function* () { yield* chunks; })())) lines.push(line);
    assert.deepEqual(lines, ['{"t":"caf\u00e9"}', '{"t":2}']);
});
