/** Keys on disk and on their way to the interface: never as plain text, never lost, and never shown. Made-up keys only. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { register } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import './helpers/fake-page.mjs';
import { BackendRegistry, backendRegistry } from '../runtime/main/engine/backends/backend-registry.js';
import { OpenClawBackend } from '../runtime/main/engine/backends/openclaw-backend.js';
import { engineOrigins, fillPolicy } from '../runtime/main/engine-pages.js';
import { StateManager } from '../runtime/main/state/state-manager.js';
import { fillIn, isLeft } from '../runtime/renderer/modules/listeners/plugin-config-helpers.js';
import { settingAt } from '../runtime/renderer/modules/setting-at.js';
import { hasMark, SAVED, withoutKeys } from '../runtime/shared/saved-keys.js';
import { cannotRun, runInElectron } from './helpers/electron-run.mjs';

globalThis.fakeElectron = { folder: '', isAvailable: true, isLocked: false, slow: 0 };
const ELECTRON = `data:text/javascript,${encodeURIComponent(`
    const fake = globalThis.fakeElectron;
    const turn = (text) => [...text].reverse().join('');
    export const app = { getPath: () => fake.folder };
    export const dialog = {};
    export const safeStorage = {
        isAsyncEncryptionAvailable: async () => fake.isAvailable,
        encryptStringAsync: async (text) => { const wait = fake.slow; fake.slow = 0; await new Promise((resolve) => setTimeout(resolve, wait)); return Buffer.from((fake.mark ?? '') + turn(text)); },
        decryptStringAsync: async (data) => { if (fake.isLocked) throw new Error('locked'); return { result: turn(data.toString()), shouldReEncrypt: false }; }
    };`)}`;
register(`data:text/javascript,${encodeURIComponent(`export const resolve = (name, context, next) => (name === 'electron' ? { url: ${JSON.stringify(ELECTRON)}, shortCircuit: true } : next(name, context));`)}`);
const { SecureStorage } = await import('../runtime/main/secure-storage.js');
const { registerStorageHandlers } = await import('../runtime/main/ipc/storage.js');

const KEY = 'made-up-key-0001';

async function setup(t, plain = null) {
    const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'dram-saved-keys-'));
    t.after(() => fs.rm(folder, { recursive: true, force: true }));
    Object.assign(globalThis.fakeElectron, { folder, isAvailable: true, isLocked: false, slow: 0, mark: '' });
    const place = path.join(folder, 'storage');
    await fs.mkdir(place);
    if (plain) await fs.writeFile(path.join(place, 'settings.json'), JSON.stringify(plain));
    const open = async () => { const storage = new SecureStorage(); await storage.initialize(); return storage; };
    const plainText = () => fs.readFile(path.join(place, 'settings.json'), 'utf8').catch(() => '');
    return { place, open, plainText, files: () => fs.readdir(place) };
}

test('without encryption a key is not saved, and everything else is', async (t) => {
    const { open, plainText } = await setup(t);
    globalThis.fakeElectron.isAvailable = false;
    const storage = await open();
    for (const key of ['settings.apiKeyOpenAI', 'gateway.token', 'channels.a.botToken', 'channels.googlechat.serviceAccount', 'env.vars.A_REFRESH']) assert.equal(await storage.set(key, KEY), false, key);
    assert.equal(await storage.set('settings.maxTokens', 500), true);
    assert.equal(await storage.set('settings.apiKeyOpenAI', ''), true);
    assert.equal(await storage.get('settings.maxTokens'), 500);
    assert.ok(!(await plainText()).includes(KEY));
});

test('on Linux without a keyring a key is not saved, because the password of the encryption is public', async (t) => {
    const { open, files } = await setup(t);
    const real = Object.getOwnPropertyDescriptor(process, 'platform');
    t.after(() => Object.defineProperty(process, 'platform', real));
    Object.defineProperty(process, 'platform', { ...real, value: 'linux' });
    for (const [mark, isKept] of [['v10', false], ['v11', true]]) {
        globalThis.fakeElectron.mark = mark;
        const storage = await open();
        assert.deepEqual([storage.isEncryptionAvailable(), await storage.setSecret('A', KEY), (await files()).includes('secure.enc')], [isKept, isKept, isKept], mark);
    }
});

test('a key that an older DRAM wrote as plain text is encrypted at the next start', async (t) => {
    const { open, plainText } = await setup(t, { settings: { apiKeyGroq: KEY, model: 'm' }, 'odd.name': { token: 'x' } });
    const storage = await open();
    assert.deepEqual([await storage.get('settings.apiKeyGroq'), await storage.get('settings.model')], [KEY, 'm']);
    assert.ok(!(await plainText()).includes(KEY));
    assert.equal(await (await open()).get('settings.apiKeyGroq'), KEY);
});

test('a file that cannot be read now is put aside, and nothing is written over it', async (t) => {
    const { open, files, place } = await setup(t);
    await (await open()).setSecret('OLD', KEY);
    globalThis.fakeElectron.isLocked = true;
    const storage = await open();
    assert.deepEqual(storage.secretNames(), []);
    assert.equal(await storage.setSecret('NEW', 'made-up-key-0002'), true);
    const aside = (await files()).find((name) => name.startsWith('secure.enc.unread-'));
    assert.ok([...await fs.readFile(path.join(place, aside), 'utf8')].reverse().join('').includes(KEY));
    globalThis.fakeElectron.isAvailable = false;
    assert.equal(await (await open()).delete('gateway.token'), false, 'it may still be in the file');
});

test('two saves at the same time keep both keys', async (t) => {
    const { open, files } = await setup(t);
    const storage = await open();
    globalThis.fakeElectron.slow = 40;
    assert.deepEqual(await Promise.all([storage.setSecret('A', KEY), storage.setSecret('B', KEY), storage.set('settings.model', 'm')]), [true, true, true]);
    assert.deepEqual((await open()).secretNames(), ['A', 'B']);
    assert.ok((await files()).every((name) => !name.endsWith('.new')));
    await storage.wipeAll();
    assert.deepEqual(await files(), []);
});

test('the interface learns that a key is saved, and never what it is', async (t) => {
    const { open } = await setup(t);
    const sent = [];
    const state = new StateManager(await open(), { sendToRenderer: (...args) => sent.push(args) });
    await state.initialize();
    const handlers = {};
    registerStorageHandlers({ handle: (name, run) => { handlers[name.slice(8)] = (...args) => run({}, ...args); } }, state, null, () => { });
    const changes = [];
    state.on('change', ({ value }) => changes.push(value));
    assert.equal(await handlers.set('settings.apiKeyOpenAI', KEY), true);
    await handlers.set('channels.x', { botToken: KEY, name: 'bot', limits: [1, 2] });
    await handlers.set('settings.maxTokens', 500);
    const seen = [await handlers.get('settings.apiKeyOpenAI'), await handlers.get('channels.x'), await handlers.getAll(), sent];
    assert.ok(!JSON.stringify(seen).includes(KEY));
    assert.deepEqual(seen.slice(0, 2), [SAVED, { botToken: SAVED, name: 'bot', limits: [1, 2] }]);
    assert.deepEqual([await handlers.get('settings.maxTokens'), await handlers.get('settings.apiKeyGroq')], [500, undefined]);
    assert.equal(changes[0], KEY, 'the main process gets the key');
    assert.equal(await handlers.set('channels.x', seen[1]), false, 'the mark is not saved over the key');
    assert.equal(state.get('channels.x').botToken, KEY);
});

test('a saved key that the user leaves as it is stays', () => {
    const input = { dataset: {}, value: '', placeholder: '' };
    fillIn(input, SAVED);
    assert.deepEqual([input.value, isLeft(input)], ['', true]);
    input.value = KEY;
    assert.equal(isLeft(input), false);
    fillIn(input, ['a', 'b']);
    assert.deepEqual([input.value, isLeft(input)], ['a, b', false]);
});

test('marks, and settings by their key', () => {
    assert.deepEqual(withoutKeys({ a: { token: '', password: null, tokens: [KEY] }, b: KEY }), { a: { token: '', password: null, tokens: [SAVED] }, b: KEY });
    assert.deepEqual([hasMark({ a: [SAVED] }), hasMark(`{"k":"${SAVED}"}`), hasMark({ a: 1, b: null })], [true, true, false]);
    assert.deepEqual([settingAt({ 'a.b': 1, a: { b: 2, c: 0 } }, 'a.b'), settingAt({ a: { c: 0 } }, 'a.c'), settingAt({ a: null }, 'a.b.c'), settingAt(undefined, 'a')], [1, 0, undefined, undefined]);
});

test('only the web server of an engine that DRAM has is allowed beside DRAM itself', async () => {
    const html = await fs.readFile(new URL('../runtime/renderer/index.html', import.meta.url), 'utf8');
    assert.ok(!/\d{5}/.test(html.slice(0, html.indexOf('<title>'))), 'the page names no port');
    assert.deepEqual(engineOrigins(), []);
    backendRegistry.registerEngine(new OpenClawBackend({}, () => { }));
    const [origin] = engineOrigins();
    const policy = fillPolicy(html, [origin]);
    assert.ok(!policy.includes('ENGINE_PAGES'));
    assert.ok(policy.includes(`connect-src 'self' dram: ${origin} ${origin.replace('http', 'ws')} https:`));
    assert.ok(!fillPolicy(html, []).includes('127.0.0.1'));
    assert.ok(new BackendRegistry());
});

test('the file of an older DRAM opens with the real encryption of this computer', { skip: cannotRun }, async (t) => {
    const seen = await runInElectron('storage-electron.mjs');
    if (seen.isSkipped) return t.skip('This computer has no place to keep the key of the encryption');
    if (seen.isPublic) return assert.deepEqual(seen, { isPublic: true, isSaved: false, files: [] }, 'anyone can open what Electron makes here');
    assert.deepEqual(seen, { old: 'made-up-old-key', isSaved: true, names: ['OLD', 'NEW'], next: 'made-up-new-key', files: ['secure.enc'], isPlain: false });
});
