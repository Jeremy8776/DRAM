/** Registry, switcher and adapter behaviour, without starting a real gateway. */
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';

import { BackendRegistry } from '../runtime/main/engine/backends/backend-registry.js';
import { HttpRestBackend } from '../runtime/main/engine/backends/http-rest-backend.js';
import { OpenClawBackend } from '../runtime/main/engine/backends/openclaw-backend.js';
import { streamLines } from '../runtime/main/engine/backends/stream-lines.js';
import { registerGatewaySwitcherHandlers } from '../runtime/main/ipc/gateway-switcher.js';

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

test('the HTTP adapter streams text, then signals the end once', async (t) => {
    t.mock.method(globalThis, 'fetch', async (url) => (String(url).endsWith('/v1/models')
        ? Response.json({ data: [{ id: 'm' }] })
        : new Response('data: {"choices":[{"delta":{"content":"Hi"}}]}\n\ndata: [DONE]\n\n')));
    const backend = new HttpRestBackend('http', 'HTTP', 'http://127.0.0.1:1/', 'm');
    await backend.initialize();
    const updates = [];
    await backend.executeRequest({ method: 'chat.send', params: {} }, (ok, data) => updates.push([ok, data]));
    assert.deepEqual(updates, [[true, { text: 'Hi' }], [true, { type: 'hello-ok' }]]);
});
