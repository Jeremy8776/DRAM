/** Model servers in Settings: what is asked, what is saved, and where a key can go. With a real HTTP server on this computer. */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import http from 'node:http';
import { register } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import './helpers/fake-page.mjs';
import { BackendRegistry } from '../runtime/main/engine/backends/backend-registry.js';
import { HttpRestBackend } from '../runtime/main/engine/backends/http-rest-backend.js';
import { keepModelServers, ModelServerLibrary } from '../runtime/main/engine/backends/model-server-library.js';
import { isExposed, newServerId, packKey, readAddress, unpackKey } from '../runtime/main/engine/backends/model-servers.js';
import { registerModelServerHandlers } from '../runtime/main/ipc/model-servers.js';
import { isSecretName } from '../runtime/main/brain/tool-server-list.js';
import { StateManager } from '../runtime/main/state/state-manager.js';
import { firstModel, lookNotes } from '../runtime/renderer/components/model-server-dialog.js';
import { serverText } from '../runtime/renderer/components/settings/model-servers.js';

globalThis.fakeElectron = { folder: '', isAvailable: true, broken: false };
const ELECTRON = `data:text/javascript,${encodeURIComponent(`
    const fake = globalThis.fakeElectron;
    const turn = (text) => [...text].reverse().join('');
    export const app = { getPath: () => fake.folder };
    export const safeStorage = {
        isAsyncEncryptionAvailable: async () => fake.isAvailable,
        encryptStringAsync: async (text) => { if (fake.broken) throw new Error('broken'); return Buffer.from(turn(text)); },
        decryptStringAsync: async (data) => ({ result: turn(data.toString()), shouldReEncrypt: false })
    };`)}`;
register(`data:text/javascript,${encodeURIComponent(`export const resolve = (name, context, next) => (name === 'electron' ? { url: ${JSON.stringify(ELECTRON)}, shortCircuit: true } : next(name, context));`)}`);
const { SecureStorage } = await import('../runtime/main/secure-storage.js');

const KEY = 'test-key-123';

async function startServer(t, models = ['m', 'n', 'm']) {
    const server = http.createServer((req, res) => {
        server.keys.push(req.headers.authorization ?? null);
        const isRefused = server.wants && req.headers.authorization !== `Bearer ${server.wants}`;
        res.writeHead(isRefused ? 401 : 200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(isRefused ? { error: `bad ${req.headers.authorization}` } : { data: server.models.map((id) => ({ id })) }));
    });
    Object.assign(server, { keys: [], models, wants: null });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => { server.closeAllConnections(); server.close(); });
    server.place = `http://127.0.0.1:${server.address().port}`;
    return server;
}

/** DRAM as it is after a start, with the files of `folder`. */
async function launch(folder) {
    globalThis.fakeElectron.folder = folder;
    const storage = new SecureStorage();
    const told = [];
    const stateManager = new StateManager(storage, { sendToRenderer: (_channel, news) => told.push(news) });
    await stateManager.initialize();
    const engines = new BackendRegistry();
    engines.registerEngine({ id: 'first', name: 'First', shutdown: async () => { } });
    engines.selectEngine('first');
    const library = new ModelServerLibrary({
        engines,
        createEngine: (server) => new HttpRestBackend(server, { send: () => { }, chats: {}, images: {}, debugLog: () => { } }),
        ...keepModelServers(stateManager),
        debugLog: () => { }
    });
    library.register();
    const handlers = {};
    registerModelServerHandlers({ handle: (name, run) => { handlers[name.replace('modelServers:', '')] = async (...args) => run({}, ...args); } }, library);
    /** All that the interface can read. */
    const seen = async () => JSON.stringify([stateManager.getAll(), told, await handlers.list()]);
    return { storage, stateManager, engines, seen, ...handlers };
}

async function setup(t) {
    const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'dram-model-servers-'));
    t.after(() => fs.rm(folder, { recursive: true, force: true }));
    Object.assign(globalThis.fakeElectron, { isAvailable: true, broken: false });
    return { folder, ...await launch(folder) };
}

const form = (address, more = {}) => ({ id: null, name: 'My box', address, key: '', keepsKey: false, ...more });
const plainFile = (folder) => fs.readFile(path.join(folder, 'storage', 'settings.json'), 'utf8');

test('a server is asked first, then saved, and is still there after a restart', async (t) => {
    const server = await startServer(t);
    server.wants = KEY;
    const { folder, look, save, list, engines, seen } = await setup(t);
    const found = await look(form(`${server.place}/v1/`, { key: ` ${KEY} ` }));
    assert.deepEqual(found, { name: 'My box', address: `${server.place}/v1`, models: ['m', 'n'], model: null, isKeyExposed: false, isMoved: false });
    assert.deepEqual((await list()).servers, [], 'nothing is saved by looking');
    assert.equal(engines.hasEngine('server-my-box'), false);

    assert.equal(await save('n'), 'server-my-box');
    const summary = { id: 'server-my-box', name: 'My box', address: `${server.place}/v1`, model: 'n', hasKey: true, isDefault: false };
    assert.deepEqual(await list(), { servers: [summary], canKeepKeys: true });
    assert.deepEqual(await engines.getEngine('server-my-box').listModels(), ['m', 'n', 'm'], 'the engine has the key');
    assert.ok(!(await seen()).includes(KEY), 'the interface never gets the key');
    assert.ok(!(await plainFile(folder)).includes(KEY));

    const later = await launch(folder);
    assert.deepEqual((await later.list()).servers, [summary]);
    assert.deepEqual(await later.engines.getEngine('server-my-box').listModels(), ['m', 'n', 'm']);
    assert.ok(!(await later.seen()).includes(KEY));
});

test('only what answered can be saved, once, and with a model that it has', async (t) => {
    const server = await startServer(t);
    const { look, save, list } = await setup(t);
    await assert.rejects(save('m'), /Ask the server for its models first/);
    await look(form(server.place));
    await assert.rejects(save('other'), /Ask the server/);
    await look(form(server.place));
    await save('m');
    await assert.rejects(save('m'), /Ask the server/);
    await look(form(server.place));
    server.models = [];
    await assert.rejects(look(form(server.place)), /answered, but it has no models/);
    await assert.rejects(save('m'), /Ask the server/, 'a failed look takes the last one away');
    server.wants = 'another';
    await assert.rejects(look(form(server.place, { key: KEY })), (err) => /refused the request \(HTTP 401\)/.test(err.message) && !err.message.includes(KEY));
    await assert.rejects(look(form('http://127.0.0.1:1')), /could not reach My box/);
    assert.equal((await list()).servers.length, 1);
});

test('a saved key goes only to the address it was typed for', async (t) => {
    const [server, other] = [await startServer(t), await startServer(t)];
    const { folder, look, save, list, stateManager } = await setup(t);
    await look(form(server.place, { key: KEY }));
    const id = await save('m');

    await assert.rejects(look(form(other.place, { id, keepsKey: true })), /The saved key belongs to http:\/\/127\.0\.0\.1/);
    assert.deepEqual(other.keys, [], 'the other server was not even asked');

    const same = await look(form(`${server.place}/v1`, { id, name: 'Renamed', keepsKey: true }));
    assert.deepEqual([same.model, same.isMoved, server.keys.at(-1)], ['m', false, `Bearer ${KEY}`]);
    assert.equal(await save('n'), id, 'the chats stay with the same engine');
    assert.deepEqual((await list()).servers.map(({ name, model, hasKey }) => [name, model, hasKey]), [['Renamed', 'n', true]]);

    // Someone changes the plain file by hand.
    await stateManager.set('modelServers.my-box', { name: 'Renamed', baseUrl: other.place, model: 'n' });
    const later = await launch(folder);
    await later.engines.getEngine(id).listModels();
    assert.deepEqual([other.keys, (await later.list()).servers[0].hasKey], [[null], false]);

    await later.look(form(other.place, { id }));
    await later.save('m');
    assert.equal(later.storage.getSecret('model-server:my-box'), null, 'a key that is not wanted any more is deleted');
});

test('no key is kept as plain text, and a full disk changes nothing', async (t) => {
    const server = await startServer(t);
    const { folder, look, save, list, storage } = await setup(t);
    await look(form(server.place, { key: KEY }));
    globalThis.fakeElectron.broken = true;
    await assert.rejects(save('m'), /could not save the key, so nothing changed/);
    assert.deepEqual((await list()).servers, []);
    globalThis.fakeElectron.broken = false;

    await look(form(server.place, { key: KEY }));
    const { saveSettings } = storage;
    storage.saveSettings = async () => false;
    await assert.rejects(save('m'), /could not save this server/);
    assert.equal(storage.getSecret('model-server:my-box'), null, 'a key without a server is not left behind');
    storage.saveSettings = saveSettings;

    storage.canEncrypt = false;
    await assert.rejects(look(form(server.place, { key: KEY })), /keeps no keys/);
    await look(form(server.place));
    await save('m');
    assert.deepEqual([(await list()).canKeepKeys, (await plainFile(folder)).includes(KEY)], [false, false]);
});

test('a server can be removed with its key, but not while new chats use it', async (t) => {
    const server = await startServer(t);
    const { folder, look, save, list, remove, engines, storage } = await setup(t);
    await look(form(server.place, { key: KEY }));
    const id = await save('m');
    engines.selectEngine(id);
    assert.equal((await list()).servers[0].isDefault, true);
    await assert.rejects(remove(id), /New chats use My box/);
    engines.selectEngine('first');
    await remove(id);
    assert.deepEqual([(await list()).servers, engines.hasEngine(id), storage.secretNames()], [[], false, []]);
    assert.deepEqual((await (await launch(folder)).list()).servers, []);
    await assert.rejects(remove('first'), /does not have this model server/, 'only a model server can be removed here');
});

test('a key from an older DRAM moves out of what the interface can read', async (t) => {
    const server = await startServer(t);
    const { folder, storage } = await setup(t);
    await storage.set('modelServers.old', { name: 'Old', baseUrl: server.place, model: 'm' });
    await storage.set('modelServers.old.apiKey', KEY);
    const later = await launch(folder);
    while ((await later.seen()).includes(KEY)) await new Promise((resolve) => setTimeout(resolve, 5));
    // The next start reads the file, which is written a moment after.
    while ((await fs.readFile(path.join(folder, 'storage', 'settings.json'), 'utf8')).includes('modelServers.old.apiKey')) await new Promise((resolve) => setTimeout(resolve, 5));
    const last = await launch(folder);
    assert.ok(!(await last.seen()).includes(KEY));
    assert.equal((await last.list()).servers[0].hasKey, true);
    await last.engines.getEngine('server-old').listModels();
    assert.equal(server.keys.at(-1), `Bearer ${KEY}`);
});

test('a wrong form is refused before anything is asked', async (t) => {
    const { look } = await setup(t);
    for (const [more, reason] of [
        [{ address: '' }, /not a web address/], [{ address: 'file:///c:/x' }, /not a web address/], [{ address: 'ftp://x' }, /not a web address/],
        [{ address: 'http://me:pw@x' }, /The key has its own field/], [{ address: 'http://x/?key=1' }, /The key has its own field/],
        [{ name: 'a\nb' }, /one line/], [{ key: 'two words' }, /without spaces/], [{ key: 'kéy' }, /without spaces/],
        [{ id: 'server-gone' }, /does not have this model server/], [{ id: 7 }, /expected string/], [{ name: undefined }, /expected string/]
    ]) await assert.rejects(look(form('http://127.0.0.1:1', more)), reason);
});

test('addresses, ids and keys', () => {
    for (const [typed, address] of [
        ['localhost:1234', 'http://localhost:1234'], ['192.168.1.5:80/v1/', 'http://192.168.1.5/v1'], ['box.local', 'http://box.local'],
        ['models.example/api/v1', 'https://models.example/api/v1'], ['HTTP://Models.example', 'http://models.example'],
        ['https://x.example/v1/chat/completions', 'https://x.example/v1'], ['x.example/v1/models/', 'https://x.example/v1'], ['[::1]:8080', 'http://[::1]:8080']
    ]) assert.equal(readAddress(typed), address);
    assert.deepEqual(['http://localhost:1', 'http://127.0.0.1', 'http://[::1]', 'https://x.example', 'http://x.example', 'http://192.168.1.5'].map(isExposed), [false, false, false, false, true, true]);
    assert.equal(newServerId('My Box!', ['server-my-box', 'server-my-box-2']), 'my-box-3');
    assert.equal(newServerId('模型', []), 'model');
    assert.match(newServerId('x'.repeat(99), ['server-' + 'x'.repeat(32)]), /^[a-z0-9-]{1,40}$/);
    const packed = packKey('https://x.example/v1', KEY);
    assert.equal(unpackKey('https://x.example/other', packed), KEY);
    for (const place of ['http://x.example', 'https://x.example:444', 'https://x.example.evil']) assert.equal(unpackKey(place, packed), null);
    assert.equal(isSecretName('model-server:my-box'), false, 'the list of tool servers cannot name it');
});

test('the words in Settings', () => {
    assert.equal(serverText({ model: 'm', hasKey: true, isDefault: true }), 'm · Key saved, encrypted · New chats use it');
    assert.equal(serverText({ model: 'm', hasKey: false, isDefault: false }), 'm · No key');
    assert.deepEqual(lookNotes({ address: 'a', isKeyExposed: false, isMoved: false }), []);
    assert.equal(lookNotes({ address: 'a', isKeyExposed: true, isMoved: true }).length, 2);
    assert.deepEqual([firstModel({ model: 'n', models: ['m', 'n'] }), firstModel({ model: null, models: ['m'] }), firstModel({ model: null, models: ['m', 'n'] })], ['n', 'm', '']);
});
