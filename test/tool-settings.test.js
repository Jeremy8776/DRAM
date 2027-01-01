/** The list of tool servers and its secrets in Settings: what it shows, and that a secret's value never comes out. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { register } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import './helpers/fake-page.mjs';
import { createToolServers } from '../runtime/main/brain/tool-servers.js';
import { registerToolHandlers } from '../runtime/main/ipc/tools.js';
import { secretText, stateText } from '../runtime/renderer/components/settings/tool-servers.js';

/** Electron for the encrypted storage: it turns the text around, and `broken` makes it fail. */
globalThis.fakeElectron = { folder: '', isAvailable: true, broken: false };
const ELECTRON = `data:text/javascript,${encodeURIComponent(`
    const fake = globalThis.fakeElectron;
    const turn = (text) => [...text].reverse().join('');
    export const app = { getPath: () => fake.folder };
    export const safeStorage = {
        isEncryptionAvailable: () => fake.isAvailable,
        encryptString: (text) => { if (fake.broken) throw new Error('broken'); return Buffer.from(turn(text)); },
        decryptString: (data) => turn(data.toString())
    };`)}`;
register(`data:text/javascript,${encodeURIComponent(`export const resolve = (name, context, next) => (name === 'electron' ? { url: ${JSON.stringify(ELECTRON)}, shortCircuit: true } : next(name, context));`)}`);
const { SecureStorage } = await import('../runtime/main/secure-storage.js');

const VALUE = 'hunter2-very-secret';

async function setup(t, servers) {
    const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'dram-tool-settings-'));
    t.after(() => fs.rm(folder, { recursive: true, force: true }));
    Object.assign(globalThis.fakeElectron, { folder, isAvailable: true, broken: false });
    const file = path.join(folder, 'home', 'mcp.json');
    const write = async (value) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, typeof value === 'string' ? value : JSON.stringify({ mcpServers: value })); };
    if (servers) await write(servers);
    const values = {};
    const stateManager = { get: (key) => values[key], set: async (key, value) => { values[key] = value; } };
    const storage = new SecureStorage();
    await storage.initialize();
    const opened = [];
    const toolServers = createToolServers({
        file, stateManager, findProgram: async (command) => (command === 'gone' ? null : `/bin/${command}`),
        secrets: { get: (name) => storage.getSecret(name), ask: async () => null }
    });
    const handlers = {};
    registerToolHandlers({ handle: (name, run) => { handlers[name] = (...args) => run({}, ...args); } }, {
        open: async (each) => { opened.push(each); return ''; },
        servers: toolServers,
        secrets: {
            names: () => storage.secretNames(), canKeep: () => storage.isEncryptionAvailable(),
            replace: (name) => storage.setSecret(name, VALUE), forget: (name) => storage.deleteSecret(name)
        }
    });
    const chat = (id) => toolServers.choose({ id, agentName: 'A', isNew: true, accepts: { http: true, sse: true } }, async () => 'use', new AbortController().signal);
    return { file, write, storage, handlers, opened, chat, toolServers };
}

test('each server has its state, and no value from the file is shown', async (t) => {
    const { handlers, write, chat, storage } = await setup(t, {
        files: { command: 'files', args: ['--key', VALUE], env: { KEY: '${secret:FILES}', PLAIN: VALUE } },
        web: { url: `https://me:${VALUE}@tools.example/${VALUE}?key=${VALUE}`, headers: { A: '${secret:SHARED}' } },
        lost: { command: 'gone' }, bad: { command: 'x', cwd: '/w' },
        old: { command: 'old', disabled: true, env: { A: '${secret:SHARED}' } }
    });
    const states = async () => Object.fromEntries((await handlers['tools:list']()).servers.map(({ name, state }) => [name, state]));
    assert.deepEqual(await states(), { files: 'new', web: 'new', lost: 'unusable', bad: 'unusable', old: 'off' });
    await storage.setSecret('FILES', VALUE);
    await storage.setSecret('UNUSED', VALUE);
    await chat('one');
    const list = await handlers['tools:list']();
    assert.ok(!JSON.stringify(list).includes(VALUE));
    assert.equal(list.servers.find(({ name }) => name === 'web').place, 'https://tools.example');
    assert.equal(list.servers.find(({ name }) => name === 'files').state, 'approved');
    assert.deepEqual(list.secrets, [
        { name: 'FILES', isSaved: true, usedBy: ['files'] }, { name: 'SHARED', isSaved: false, usedBy: ['web', 'old'] }, { name: 'UNUSED', isSaved: true, usedBy: [] }
    ]);
    await write({ files: { command: 'files', args: ['more'] } });
    assert.deepEqual(await states(), { files: 'changed' });
});

test('an approval can be taken back, and the next chat is asked about again', async (t) => {
    const { handlers, chat } = await setup(t, { a: { command: 'a' }, b: { command: 'b' } });
    await chat('one');
    await handlers['tools:askAgain']('a');
    assert.deepEqual((await handlers['tools:list']()).servers.map(({ state }) => state), ['new', 'approved']);
});

test('a file with a mistake says so, and turning a server off is news for an open chat', async (t) => {
    const { handlers, write, chat, toolServers } = await setup(t, { a: { command: 'a' } });
    await chat('one');
    await write({ a: { command: 'a', disabled: true } });
    assert.match(await toolServers.news('one'), /^The list of tool servers changed/);
    await write('{');
    const list = await handlers['tools:list']();
    assert.match(list.mistake, /is not valid JSON/);
    assert.deepEqual(list.servers, [{ name: 'a', state: 'off' }], 'the last good list');
});

test('opening the file makes an empty list only when there is none', async (t) => {
    const { handlers, file, opened, write } = await setup(t);
    assert.deepEqual((await handlers['tools:list']()).servers, []);
    await handlers['tools:openFile']();
    assert.deepEqual(JSON.parse(await fs.readFile(file, 'utf8')), { mcpServers: {} });
    await write({ a: { command: 'a' } });
    await handlers['tools:openFile']();
    assert.ok((await fs.readFile(file, 'utf8')).includes('"a"'));
    assert.deepEqual(opened, [file, file]);
});

test('a secret is replaced and deleted on disk, and stays when the disk refuses', async (t) => {
    const { handlers, storage } = await setup(t);
    const onDisk = async () => { const fresh = new SecureStorage(); await fresh.initialize(); return fresh.getSecret('KEY'); };
    await storage.setSecret('KEY', 'before');
    globalThis.fakeElectron.broken = true;
    assert.equal(await handlers['tools:replaceSecret']('KEY'), false);
    await assert.rejects(handlers['tools:forgetSecret']('KEY'), /It is still saved/);
    assert.deepEqual([storage.getSecret('KEY'), await onDisk()], ['before', 'before']);
    globalThis.fakeElectron.broken = false;
    assert.equal(await handlers['tools:replaceSecret']('KEY'), true);
    assert.equal(await onDisk(), VALUE);
    await handlers['tools:forgetSecret']('KEY');
    assert.deepEqual([storage.secretNames(), await onDisk()], [[], null]);
    for (const name of ['a.b', '__proto__', '', 7]) await assert.rejects(handlers['tools:forgetSecret'](name));
});

test('the words in Settings', () => {
    assert.equal(stateText({ state: 'unusable', why: 'no.' }), 'Cannot be used: no.');
    assert.equal(secretText({ isSaved: true, usedBy: ['a', 'b'] }), 'Saved, encrypted · Used by a, b');
    assert.equal(secretText({ isSaved: false, usedBy: [] }), 'Not saved. DRAM asks for it when a chat needs it · No server in the list uses it');
});
