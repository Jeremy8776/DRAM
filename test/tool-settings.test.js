/** The list of tool servers and its secrets in Settings: what it shows, and that a secret's value never comes out. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { register } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import './helpers/fake-page.mjs';
import { newSecretName, ToolServerFile } from '../runtime/main/brain/tool-server-file.js';
import { createToolServers } from '../runtime/main/brain/tool-servers.js';
import { registerKeyHandlers } from '../runtime/main/ipc/keys.js';
import { registerToolHandlers } from '../runtime/main/ipc/tools.js';
import { stateText } from '../runtime/renderer/components/settings/tool-servers.js';
import { readLines, readRows } from '../runtime/renderer/components/tool-server-dialog.js';

/** Electron for the encrypted storage: it turns the text around, and `broken` makes it fail. */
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

const VALUE = 'hunter2-very-secret';
const NEW = { was: null, print: '', name: 'new', transport: 'local', command: 'new', args: [], url: '', values: [] };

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
    const secrets = {
        names: () => storage.secretNames(), canKeep: () => storage.isEncryptionAvailable(), set: (name, value) => storage.setSecret(name, value),
        replace: (name) => storage.setSecret(name, VALUE), forget: (name) => storage.deleteSecret(name)
    };
    const keys = {};
    registerKeyHandlers({ handle: (name, run) => { keys[name] = (...args) => run({}, ...args); } }, {
        secrets, servers: toolServers, agentKeys: { holders: () => [], forgetKey: async () => { } }, agents: () => [], others: () => []
    });
    registerToolHandlers({ handle: (name, run) => { handlers[name] = (...args) => run({}, ...args); } }, {
        open: async (each) => { opened.push(each); return ''; },
        servers: toolServers,
        list: new ToolServerFile({ file, askAgain: (name) => toolServers.askAgain(name), secrets }),
        tests: { run: async () => null, stop() { }, stopAll() { } },
        canKeepSecrets: secrets.canKeep
    });
    const read = () => fs.readFile(file, 'utf8');
    const entries = async () => JSON.parse(await read()).mcpServers;
    const states = async () => Object.fromEntries((await handlers['tools:list']()).servers.map(({ name, state }) => [name, state]));
    const chat = (id) => toolServers.choose({ id, agentName: 'A', isNew: true, accepts: { http: true, sse: true } }, async () => 'use', new AbortController().signal);
    return { file, write, read, entries, states, storage, handlers, keys, opened, chat, toolServers };
}

test('each server has its state, and no value from the file is shown', async (t) => {
    const { handlers, keys, write, chat, storage, states } = await setup(t, {
        files: { command: 'files', args: ['--key', VALUE], env: { KEY: '${secret:FILES}', PLAIN: VALUE } },
        web: { url: `https://me:${VALUE}@tools.example/${VALUE}?key=${VALUE}`, headers: { A: '${secret:SHARED}' } },
        lost: { command: 'gone' }, bad: { command: 'x', cwd: '/w' },
        old: { command: 'old', disabled: true, env: { A: '${secret:SHARED}' } }
    });
    assert.deepEqual(await states(), { files: 'new', web: 'new', lost: 'unusable', bad: 'unusable', old: 'off' });
    await storage.setSecret('FILES', VALUE);
    await storage.setSecret('UNUSED', VALUE);
    await chat('one');
    const list = await handlers['tools:list']();
    assert.ok(!JSON.stringify(list).includes(VALUE));
    assert.equal(list.servers.find(({ name }) => name === 'web').place, 'https://tools.example');
    assert.equal(list.servers.find(({ name }) => name === 'files').state, 'approved');
    const { keys: saved } = await keys['keys:list']();
    assert.ok(!JSON.stringify(saved).includes(VALUE));
    assert.deepEqual(saved, [
        { name: 'FILES', isSaved: true, usedBy: ['files'], givenTo: [] }, { name: 'SHARED', isSaved: false, usedBy: ['web', 'old'], givenTo: [] }, { name: 'UNUSED', isSaved: true, usedBy: [], givenTo: [] }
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
    assert.deepEqual(list.servers, [{ name: 'a', state: 'off', can: ['change', 'turn', 'remove'] }], 'the last good list');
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
    const { keys, storage } = await setup(t);
    const onDisk = async () => { const fresh = new SecureStorage(); await fresh.initialize(); return fresh.getSecret('KEY'); };
    await storage.setSecret('KEY', 'before');
    globalThis.fakeElectron.broken = true;
    assert.equal(await keys['keys:replace']('KEY'), false);
    await assert.rejects(keys['keys:add']('NEW', VALUE), /could not save/);
    await assert.rejects(keys['keys:forget']('KEY'), /It is still saved/);
    assert.deepEqual([storage.getSecret('KEY'), await onDisk()], ['before', 'before']);
    globalThis.fakeElectron.broken = false;
    assert.equal(await keys['keys:replace']('KEY'), true);
    assert.equal(await onDisk(), VALUE);
    await keys['keys:forget']('KEY');
    assert.deepEqual([storage.secretNames(), await onDisk()], [[], null]);
    for (const name of ['a.b', '__proto__', '', 7]) await assert.rejects(keys['keys:forget'](name));
});

test('a server is added, and DRAM still asks before the first chat gets it', async (t) => {
    const { handlers, entries, states, chat } = await setup(t);
    await handlers['tools:save']({ ...NEW, name: ' files ', command: 'npx', args: ['-y', 'a b'], values: [{ name: 'MODE', value: 'x', kind: 'plain' }] });
    await handlers['tools:save']({ ...NEW, name: 'web', transport: 'http', command: '', url: 'https://x.example/mcp' });
    assert.deepEqual(await entries(), { files: { command: 'npx', args: ['-y', 'a b'], env: { MODE: 'x' } }, web: { type: 'http', url: 'https://x.example/mcp' } });
    assert.deepEqual(await states(), { files: 'new', web: 'new' });
    assert.deepEqual((await chat('one')).servers[0], { name: 'files', transport: 'local', target: '/bin/npx', args: ['-y', 'a b'], values: { MODE: 'x' } });
});

test('only the entry in question changes, and the file keeps its look', async (t) => {
    const before = '\uFEFF' + JSON.stringify({ theirs: { a: [1] }, mcpServers: { a: { command: 'a' }, b: { type: 'stdio', command: 'b', timeout: 9, disabled: true }, bad: 7 }, last: null }, null, '\t').replaceAll('\n', '\r\n');
    const { handlers, write, read } = await setup(t);
    await write(before);
    const form = await handlers['tools:form']('b');
    await handlers['tools:save']({ ...form, name: 'c', args: ['x'] });
    const text = await read();
    assert.ok(text.startsWith('\uFEFF{\r\n\t"theirs"') && !/[^\r]\n/.test(text));
    assert.equal(JSON.stringify(JSON.parse(text.slice(1))), JSON.stringify({ theirs: { a: [1] }, mcpServers: { a: { command: 'a' }, c: { command: 'b', args: ['x'], timeout: 9, disabled: true }, bad: 7 }, last: null }));
});

test('a key from the form is encrypted, and the file gets its name', async (t) => {
    const { handlers, storage, entries, read, chat } = await setup(t, { old: { command: 'old', env: { A: '${secret:WEB_AUTHORIZATION}' }, disabled: true } });
    const web = { ...NEW, name: 'web', transport: 'http', command: '', url: 'https://x.example', values: [{ name: 'Authorization', value: `Bearer ${VALUE}`, kind: 'secret' }] };
    await handlers['tools:save'](web);
    assert.deepEqual((await entries()).web.headers, { Authorization: '${secret:WEB_AUTHORIZATION_2}' }, 'another server names the first one');
    assert.ok(!(await read()).includes(VALUE));
    assert.equal((await chat('one')).servers[0].values.Authorization, `Bearer ${VALUE}`);

    const before = await read();
    globalThis.fakeElectron.broken = true;
    await assert.rejects(handlers['tools:save']({ ...web, name: 'more' }), /could not save the value/);
    globalThis.fakeElectron.broken = false;
    storage.canEncrypt = false;
    await assert.rejects(handlers['tools:save']({ ...web, name: 'more' }), /keeps no secrets/);
    assert.deepEqual([await read(), storage.secretNames()], [before, ['WEB_AUTHORIZATION_2']]);
});

test('a file that cannot be written leaves no secret behind', async (t) => {
    const { file, storage } = await setup(t);
    let kept = null;
    const set = async (name, value) => {
        kept = name;
        await fs.writeFile(path.dirname(file), 'a file where the folder should be');
        return storage.setSecret(name, value);
    };
    const list = new ToolServerFile({ file, askAgain: async () => { }, secrets: { names: () => [], canKeep: () => true, set, forget: (name) => storage.deleteSecret(name) } });
    await assert.rejects(list.save({ ...NEW, values: [{ name: 'KEY', value: VALUE, kind: 'secret' }] }), /could not write .* Nothing changed/);
    assert.deepEqual([kept, storage.secretNames()], ['NEW_KEY', []]);
});

test('a key that is in the file as text is not shown, and stays', async (t) => {
    const { handlers, entries } = await setup(t, { a: { command: 'a', env: { API_KEY: VALUE, PLACE: 'here', OTHER: '${secret:X}', URL: `https://me:${VALUE}@x.example` } } });
    const form = await handlers['tools:form']('a');
    assert.ok(!JSON.stringify(form).includes(VALUE));
    assert.deepEqual(form.values.map(({ kind }) => kind), ['hidden', 'plain', 'plain', 'hidden']);
    await handlers['tools:save']({ ...form, values: form.values.slice(0, 3) });
    assert.deepEqual((await entries()).a.env, { API_KEY: VALUE, PLACE: 'here', OTHER: '${secret:X}' });
    await assert.rejects(handlers['tools:save']({ ...NEW, values: [{ name: 'API_KEY', value: '', kind: 'hidden' }] }), /no value for "API_KEY"/);
});

test('a server is turned off and on, changed and removed', async (t) => {
    const { handlers, entries, states, chat, write } = await setup(t, { a: { command: 'a', note: 'mine' }, b: { command: 'b' }, bad: { command: 'x', cwd: '/w' } });
    await chat('one');
    await handlers['tools:turn']('a', false);
    assert.deepEqual([(await entries()).a, (await states()).a], [{ command: 'a', note: 'mine', disabled: true }, 'off']);
    await handlers['tools:turn']('a', true);
    assert.equal((await states()).a, 'approved', 'the same entry as before');
    const form = await handlers['tools:form']('a');
    await handlers['tools:save']({ ...form, args: ['x'] });
    assert.equal((await states()).a, 'changed');
    await assert.rejects(handlers['tools:save']({ ...form, args: ['y'] }), /changed in the file while this was open/);

    await handlers['tools:remove']('b');
    await write({ ...await entries(), b: { command: 'b' } });
    assert.equal((await states()).b, 'new', 'the approval went with it');
    await handlers['tools:save']({ ...await handlers['tools:form']('b'), name: 'c' });
    assert.deepEqual(Object.keys(await entries()), ['a', 'bad', 'c']);
    const { servers } = await handlers['tools:list']();
    assert.deepEqual(servers.find(({ name }) => name === 'bad').can, ['turn', 'remove']);
    await handlers['tools:remove']('bad');
    for (const act of ['form', 'turn', 'remove']) await assert.rejects(handlers[`tools:${act}`]('bad', true), /not in the file any more/);
});

test('a wrong form or a wrong file changes nothing', async (t) => {
    const { handlers, write, read } = await setup(t, { a: { command: 'a' }, lines: { command: 'a', args: ['x\ny'] } });
    const before = await read();
    for (const [more, reason] of [
        [{ name: 'a' }, /with the name "a" already/], [{ name: '' }, /must start with a letter/], [{ command: ' ' }, /"command" is missing/],
        [{ transport: 'http' }, /must be a web address/], [{ transport: 'ftp' }, /kind of server/], [{ args: 'x' }, /expected array/],
        [{ args: ['${secret:X}'] }, /a secret can only be used in "env"/],
        [{ values: [{ name: 'A', value: '', kind: 'plain' }, { name: 'A', value: '', kind: 'plain' }] }, /"A" is there twice/],
        [{ values: [{ name: 'A B', value: 'x', kind: 'secret' }] }, /a name that cannot be used/],
        [{ values: [{ name: 'A', value: 'x\ny', kind: 'secret' }] }, /one line of text/], [{ values: [{ name: 'A', value: 'x', kind: 'other' }] }, /kind of value/]
    ]) await assert.rejects(handlers['tools:save']({ ...NEW, ...more }), reason);
    await assert.rejects(handlers['tools:form']('lines'), /Change this server in the file/);
    assert.equal(await read(), before);
    await write('{ "mcpServers": { } // mine\n}');
    for (const act of [() => handlers['tools:save'](NEW), () => handlers['tools:turn']('a', false)]) await assert.rejects(act, /is not valid JSON.*Put that right/);
    assert.equal(await read(), '{ "mcpServers": { } // mine\n}');
});

test('what the form reads, and the names it gives to secrets', () => {
    assert.deepEqual(readLines('-y\r\n C:\\My files\n\n'), ['-y', ' C:\\My files']);
    const row = { name: 'A ', value: 'x', isSecret: false, isHidden: false };
    assert.deepEqual(readRows([
        row, { ...row, isSecret: true }, { ...row, value: '', isSecret: true }, { ...row, name: 'K', value: '', isSecret: true, isHidden: true }, { ...row, name: ' ', value: '' }
    ]), [
        { name: 'A', value: 'x', kind: 'plain' }, { name: 'A', value: 'x', kind: 'secret' }, { name: 'A', value: '', kind: 'plain' }, { name: 'K', value: '', kind: 'hidden' }
    ]);
    assert.equal(newSecretName('my files', 'api-key', ['MY_FILES_API_KEY']), 'MY_FILES_API_KEY_2');
    assert.equal(newSecretName('模型', '7', []), 'SECRET');
});

test('the words in Settings', () => {
    assert.equal(stateText({ state: 'unusable', why: 'no.' }), 'Cannot be used: no.');
});
