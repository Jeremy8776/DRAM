/** Getting, testing, adding and removing an agent. Real archives and processes, a fake npm, and no network. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { ownAgentId, readAddedAgents } from '../runtime/main/engine/backends/acp-agents.js';
import { registryPlatform } from '../runtime/main/engine/backends/acp-registry-format.js';
import { AgentLibrary } from '../runtime/main/engine/backends/agent-library.js';
import { BackendRegistry } from '../runtime/main/engine/backends/backend-registry.js';
import { registerAgentHandlers } from '../runtime/main/ipc/agents.js';

const IS_WINDOWS = process.platform === 'win32';
const AGENT = fileURLToPath(new URL('./helpers/fake-acp-agent.mjs', import.meta.url));
const TAR = IS_WINDOWS ? path.join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar';
const exists = (file) => fs.access(file).then(() => true, () => false);

/** A program that runs a script with this Node, as npm's own commands do. */
async function addProgram(folder, name, script, ...args) {
    const file = path.join(folder, IS_WINDOWS ? `${name}.cmd` : name);
    await fs.mkdir(folder, { recursive: true });
    const line = [process.execPath, script, ...args].map((each) => `"${each}"`).join(' ');
    await fs.writeFile(file, IS_WINDOWS ? `@${line} %*\r\n` : `#!/bin/sh\nexec ${line} "$@"\n`, { mode: 0o755 });
    return file;
}

async function setup(t) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dram library '));
    t.after(() => fs.rm(root, { recursive: true, force: true, maxRetries: 5 }));
    await addProgram(path.join(root, 'pack', 'tool'), 'sample', AGENT);
    const archive = path.join(root, 'sample.tgz');
    execFileSync(TAR, ['-czf', archive, '-C', path.join(root, 'pack'), 'tool']);
    const bytes = await fs.readFile(archive);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const cmd = IS_WINDOWS ? './tool\\sample.cmd' : './tool/sample';

    const site = { version: '1.0.0', bytes, sha256, extra: [], wait: null };
    const entry = (id, distribution, version = '1.0.0') => ({ id, name: id.toUpperCase(), version, description: 'An agent', authors: [], license: 'MIT', distribution });
    const answer = async (url, { method, signal } = {}) => {
        if (url.endsWith('registry.json')) {
            const binary = { [registryPlatform()]: { archive: 'https://example.com/sample.tgz', cmd, args: ['acp'], ...(site.sha256 ? { sha256: site.sha256 } : {}) } };
            return new Response(JSON.stringify({ version: '1.0.0', agents: [entry('sample', { binary }, site.version), entry('packed', { npx: { package: '@scope/packed@1.0.0', args: ['acp'] } }), entry('snake', { uvx: { package: 'snake==1.0.0' } }), ...site.extra] }));
        }
        assert.equal(url, 'https://example.com/sample.tgz');
        const headers = { 'content-length': String(site.bytes.length) };
        if (method === 'HEAD') return new Response(null, { headers });
        if (!site.wait) return new Response(site.bytes, { headers });
        return new Response(new ReadableStream({ start: (stream) => { stream.enqueue(site.bytes.subarray(0, 10)); signal.addEventListener('abort', () => stream.error(signal.reason)); site.wait(); } }), { headers });
    };

    const engines = new BackendRegistry();
    const calls = [];
    const createEngine = ({ id, name }) => ({ id, name, tier: 'universal-runner', isAvailable: async () => true, initialize: async () => { }, shutdown: async () => { calls.push(`stop ${id}`); }, isConnected: () => false, executeRequest: async () => { }, getModels: async () => [] });
    engines.registerEngine(createEngine({ id: 'house', name: 'House' }));
    engines.selectEngine('house');
    const store = { agents: {} };
    const progress = [];
    const programsFolder = path.join(root, 'programs');
    // The PATH holds only what the test puts there, so that no agent or npm of this computer is found. The tar of
    // Linux starts gzip from the PATH, so gzip alone is linked in.
    const bin = path.join(root, 'bin');
    await fs.mkdir(bin);
    if (process.platform === 'linux') await fs.symlink('/usr/bin/gzip', path.join(bin, 'gzip'));
    const library = new AgentLibrary({
        engines, createEngine, programsFolder, cacheFile: path.join(root, 'list.json'),
        saved: { get: () => readAddedAgents(store.agents), set: async (agents) => { store.agents = JSON.parse(JSON.stringify(agents)); return true; } },
        getStartFolder: async () => root, onProgress: (each) => progress.push(each),
        env: { ...process.env, PATH: bin }, version: '0.0.0', debugLog: () => { }, fetch: answer, testTimeoutMs: 20_000
    });
    const offer = async (id = 'sample') => (await library.list()).offers.find((each) => each.id === id);
    return { root, site, engines, calls, store, progress, programsFolder, library, offer, entry };
}

test('an agent is downloaded, checked, tested, added and removed', async (t) => {
    const { library, offer, progress, programsFolder, store, engines, site } = await setup(t);
    const before = await offer();
    const folder = path.join(programsFolder, 'sample', '1.0.0');
    assert.deepEqual([before.launch, before.source.kind, before.source.folder, before.addedVersion], [null, 'download', folder, null]);
    assert.equal(await library.downloadSize('sample'), site.bytes.length);
    await assert.rejects(library.test({ offerId: 'sample' }), /did not find the program of/);
    await assert.rejects(library.add(), /Test the agent first/);

    await library.install('sample');
    assert.deepEqual(progress.at(-1), { offerId: 'sample', received: site.bytes.length, total: site.bytes.length });
    assert.deepEqual(await fs.readdir(path.join(programsFolder, 'sample')), ['1.0.0'], 'nothing is left over');
    const { launch, isCertain } = await offer();
    assert.deepEqual([path.dirname(launch.program), launch.args, isCertain], [path.join(folder, 'tool'), ['acp'], true]);
    assert.deepEqual(store.agents, {}, 'a download adds nothing');

    assert.equal((await library.test({ offerId: 'sample' })).images, true);
    assert.equal(await library.add(), 'public-sample');
    await assert.rejects(library.add(), /Test the agent first/, 'one test is good for one agent');
    assert.ok(engines.hasEngine('public-sample'));
    const view = await library.list();
    assert.equal(view.offers[0].addedVersion, '1.0.0');
    assert.deepEqual(view.known.map(({ id, isDefault, added }) => [id, isDefault, added?.launch.program]), [['house', true, undefined], ['public-sample', false, launch.program]]);

    await assert.rejects(library.remove('house'), /that you added/);
    await library.remove('public-sample');
    assert.deepEqual([engines.hasEngine('public-sample'), store.agents, await exists(path.join(programsFolder, 'sample'))], [false, {}, false]);
});

test('a download that does not match its checksum is deleted', async (t) => {
    const { library, offer, site, programsFolder } = await setup(t);
    site.sha256 = 'ab'.repeat(32);
    await offer();
    await assert.rejects(library.install('sample'), /does not match its published checksum/);
    assert.deepEqual(await fs.readdir(path.join(programsFolder, 'sample')), []);
    assert.equal((await offer()).launch, null);
});

test('a download without a checksum is never fetched', async (t) => {
    const { library, offer, site } = await setup(t);
    site.sha256 = null;
    const { source } = await offer();
    assert.deepEqual([source.kind, source.how], ['self', 'https://example.com/sample.tgz']);
    await assert.rejects(library.install('sample'), /cannot install SAMPLE by itself/);
    assert.equal((await offer('snake')).source.how, 'uv tool install snake==1.0.0');
});

test('the user can stop a download, and only one thing runs at a time', async (t) => {
    const { library, offer, site, programsFolder } = await setup(t);
    await offer();
    const started = new Promise((resolve) => { site.wait = resolve; });
    const install = assert.rejects(library.install('sample'), /The download was stopped. Nothing was installed/);
    await started;
    await assert.rejects(library.test({ name: 'X', command: process.execPath, args: [] }), /still busy/);
    library.stop();
    await install;
    assert.deepEqual(await fs.readdir(path.join(programsFolder, 'sample')), []);
});

test('npm puts a package in a folder of its own, without running scripts', async (t) => {
    const { root, library, offer, programsFolder } = await setup(t);
    await offer('packed');
    await assert.rejects(library.install('packed'), /needs npm/);

    // Stands in for npm: writes what npm would, and the arguments that it got.
    const fake = path.join(root, 'npm.mjs');
    await fs.writeFile(fake, `
        import fs from 'node:fs';
        fs.writeFileSync('asked.json', JSON.stringify(process.argv.slice(2)));
        if (fs.existsSync(${JSON.stringify(path.join(root, 'broken'))})) { console.error('npm error code E404\\nnpm error not found'); process.exit(1); }
        fs.mkdirSync('node_modules/@scope/packed', { recursive: true });
        fs.writeFileSync('node_modules/@scope/packed/package.json', JSON.stringify({ bin: 'cli.js' }));
        fs.cpSync(${JSON.stringify(path.join(root, 'pack', 'tool'))}, 'node_modules/.bin', { recursive: true });
        fs.renameSync('node_modules/.bin/sample${IS_WINDOWS ? '.cmd' : ''}', 'node_modules/.bin/packed${IS_WINDOWS ? '.cmd' : ''}');`);
    await addProgram(path.join(root, 'bin'), 'npm', fake);
    await fs.writeFile(path.join(root, 'broken'), '');
    await assert.rejects(library.install('packed'), /npm could not get the agent: npm error code E404 npm error not found/);
    await fs.rm(path.join(root, 'broken'));

    await library.install('packed');
    const folder = path.join(programsFolder, 'packed', '1.0.0');
    const asked = JSON.parse(await fs.readFile(path.join(folder, 'asked.json'), 'utf8'));
    assert.ok(asked.includes('--ignore-scripts'));
    assert.equal(asked.at(-1), '@scope/packed@1.0.0');
    assert.equal(path.dirname((await offer('packed')).launch.program), path.join(folder, 'node_modules', '.bin'));
    await library.test({ offerId: 'packed' });
});

test('a newer version takes the place of the old one, also for new chats', async (t) => {
    const { library, offer, site, engines, calls, store, programsFolder } = await setup(t);
    const addSample = async () => { await offer(); await library.install('sample'); await library.test({ offerId: 'sample' }); await library.add(); };
    await addSample();
    await engines.switchEngine('public-sample');
    const old = engines.getCurrentEngine();
    await assert.rejects(library.remove('public-sample'), /Choose another agent for them first/);
    const newer = async () => (await library.list()).known.find(({ id }) => id === 'public-sample').newer;
    assert.equal(await newer(), null);
    site.version = '1.1.0';
    assert.deepEqual(await newer(), { offerId: 'sample', version: '1.1.0' });
    assert.deepEqual([(await offer()).addedVersion, (await offer()).launch], ['1.0.0', null]);
    calls.length = 0;
    await addSample();
    assert.deepEqual(calls, ['stop public-sample']);
    assert.notEqual(engines.getCurrentEngine(), old);
    assert.equal(engines.getCurrentEngineId(), 'public-sample');
    assert.deepEqual(await fs.readdir(path.join(programsFolder, 'sample')), ['1.1.0']);
    assert.equal(await newer(), null);
    store.agents['public-sample'].offer.version = '';
    assert.equal(await newer(), null, 'the user installed it, and DRAM does not know the version');
});

test("the user's own command is found, tested and kept as a full path", async (t) => {
    const { root, library, store, engines } = await setup(t);
    const program = await addProgram(path.join(root, 'bin'), 'mine', AGENT);
    const target = { name: 'My Agent!', command: 'mine', args: ['--flag', 'two words'] };
    assert.deepEqual(await library.resolve(target), { program, args: target.args, env: {} });
    await assert.rejects(library.resolve({ ...target, command: 'absent' }), /could not find the program "absent"/);
    for (const id of ['own-my-agent', 'own-my-agent-2']) {
        await library.test(target);
        assert.equal(await library.add(), id);
    }
    assert.equal(store.agents['own-my-agent'].command, program);
    assert.ok(engines.hasEngine('own-my-agent-2'));
});

test('a sign-in is kept in what DRAM knows about the agent', async (t) => {
    process.env.FAKE_ACP = JSON.stringify({ authMethods: [{ id: 'web', name: 'Web' }], capabilities: { auth: { status: {} } }, authState: 'unauthenticated' });
    const { root, library, store } = await setup(t).finally(() => { delete process.env.FAKE_ACP; });
    await addProgram(path.join(root, 'bin'), 'mine', AGENT);
    await library.test({ name: 'Mine', command: 'mine', args: [] });
    const id = await library.add();
    assert.equal(store.agents[id].report.needsSignIn, true);
    assert.equal((await library.signIn(id, 'web')).needsSignIn, false);
    assert.deepEqual([store.agents[id].report.needsSignIn, store.agents[id].name], [false, 'Mine']);
    await assert.rejects(library.signIn('house', 'web'), /an agent that you added/);
});

test('an agent that fails its test cannot be added, and neither can the one before it', async (t) => {
    const { root, library, store } = await setup(t);
    await addProgram(path.join(root, 'bin'), 'good', AGENT);
    await fs.writeFile(path.join(root, 'bad.mjs'), 'console.error("no licence"); process.exit(2);');
    await addProgram(path.join(root, 'bin'), 'bad', path.join(root, 'bad.mjs'));
    await library.test({ name: 'Good', command: 'good', args: [] });
    await assert.rejects(library.test({ name: 'Bad', command: 'bad', args: [] }), /Bad stopped unexpectedly \(code 2\): no licence/);
    await assert.rejects(library.add(), /Test the agent first/);
    assert.deepEqual(store.agents, {});
});

test('saved agents are read strictly, and can never take the place of an engine or name another folder', () => {
    const command = path.resolve('agent');
    const good = { name: 'A', command, args: [], env: {}, offer: { id: 'a', version: '' }, report: { signIn: [] } };
    const read = (agents) => readAddedAgents(agents).map(({ id, offer }) => [id, offer]);
    assert.deepEqual(read({ 'public-a': good, 'own-a': { ...good, offer: null } }), [['public-a', { id: 'a', version: '' }], ['own-a', null]]);
    assert.deepEqual(read({ 'public-a': { ...good, offer: { id: '../..', version: '1' } } }), [['public-a', null]]);
    assert.deepEqual(read({
        house: good, 'public-../x': good, 'own-b': { ...good, command: 'agent' }, 'own-c': { ...good, args: 'x' },
        'own-d': { ...good, env: { A: 1 } }, 'own-e': { ...good, report: null }, 'own-f': null
    }), []);
    assert.deepEqual([readAddedAgents(undefined), readAddedAgents('x')], [[], []]);
    assert.equal(ownAgentId('日本', []), 'own-agent');
});

test('what the interface sends is checked before anything uses it', async () => {
    const handlers = new Map();
    const seen = [];
    registerAgentHandlers({ handle: (channel, handler) => handlers.set(channel, handler) }, { test: async (target) => { seen.push(target); } });
    const send = (target) => handlers.get('agents:test')({}, target);
    await send({ offerId: 'a', command: 'ignored' });
    await send({ name: ' A ', command: 'a', args: ['x'] });
    assert.deepEqual(seen, [{ offerId: 'a' }, { name: 'A', command: 'a', args: ['x'] }]);
    for (const bad of [null, {}, { offerId: 7 }, { name: 'A', command: 'a' }, { name: '', command: 'a', args: [] }, { name: 'A', command: ' ', args: [] }, { name: 'A', command: 'a\nb', args: [] }, { name: 'A', command: 'a', args: ['x\ny'] }, { name: 'A', command: 'a', args: [1] }, { name: 'A', command: 'a', args: Array(51).fill('x') }]) {
        await assert.rejects(send(bad), Error, JSON.stringify(bad));
    }
    assert.equal(seen.length, 2);
});
