/** The socket bridge must talk to whichever engine is active, and survive being registered twice. */
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';

import { backendRegistry } from '../runtime/main/engine/backends/backend-registry.js';
import { registerBridgeHandlers } from '../runtime/main/ipc-bridge.js';

const engine = {
    id: 'fake', name: 'Fake', tier: 'standalone-daemon',
    connected: false, installed: true,
    isAvailable: async () => engine.installed,
    initialize: async () => { },
    shutdown: async () => { },
    isConnected: () => engine.connected,
    getNotReadyReason: () => 'config only',
    executeRequest: async (request, onUpdate) => onUpdate(true, { models: [request.method] }),
    getModels: async () => []
};

function setup(t) {
    for (const method of ['log', 'warn', 'error']) t.mock.method(console, method, () => { });
    backendRegistry.registerEngine(engine);
    backendRegistry.selectEngine('fake');
    const ipc = new EventEmitter();
    const sent = [];
    const waiting = [];
    const state = {};
    const windowManager = {
        sendToRenderer(channel, data) {
            sent.push([channel, data]);
            waiting.filter((w) => w.channel === channel).forEach((w) => w.resolve(data));
        }
    };
    const stateManager = { setTransient: async (key, value) => { state[key] = value; } };
    const register = () => registerBridgeHandlers(ipc, stateManager, windowManager, () => { });
    register();
    const next = (channel) => new Promise((resolve) => waiting.push({ channel, resolve }));
    return { ipc, sent, state, register, next };
}

test('connect reports the active engine, including why it is not ready', async (t) => {
    const { ipc, state, next } = setup(t);
    engine.connected = false;
    let data = next('socket:data');
    ipc.emit('socket:connect', {}, {});
    assert.deepEqual(JSON.parse(await data).error, { code: 'GATEWAY_NOT_READY', message: 'config only' });
    assert.equal(state['engine.status'], 'error');

    engine.connected = true;
    data = next('socket:data');
    ipc.emit('socket:connect', {}, {});
    assert.equal(JSON.parse(await data).ok, true);
    assert.equal(state['engine.status'], 'connected');
});

test('connect fails cleanly when the engine is not installed', async (t) => {
    const { ipc, state, next } = setup(t);
    engine.installed = false;
    t.after(() => { engine.installed = true; });
    const status = next('socket:status');
    ipc.emit('socket:connect', {}, {});
    assert.equal(await status, 'error');
    assert.equal(state['engine.lastError'], 'Engine not installed');
});

test('requests reach the engine once, even while disconnected and after registering twice', async (t) => {
    const { ipc, sent, register, next } = setup(t);
    register();
    engine.connected = false;
    const data = next('socket:data');
    ipc.emit('socket:send', {}, { type: 'req', id: 'r1', method: 'models.list' });
    assert.deepEqual(JSON.parse(await data), { type: 'res', id: 'r1', ok: true, payload: { models: ['models.list'] } });
    assert.equal(sent.filter(([channel]) => channel === 'socket:data').length, 1);
});
