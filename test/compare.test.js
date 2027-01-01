/** Comparing two agents: two equal copies, two chats that know each other, and work that comes back from one. Real git, fake agents. */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once, EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { ChatIndex } from '../runtime/main/chats/chat-index.js';
import { Comparisons } from '../runtime/main/compare/comparisons.js';
import { AcpBackend } from '../runtime/main/engine/backends/acp-backend.js';
import { BackendRegistry } from '../runtime/main/engine/backends/backend-registry.js';
import { createChatFiles } from '../runtime/main/engine/backends/chat-files.js';
import { createImageFiles } from '../runtime/main/engine/backends/image-files.js';
import { registerChatHandlers } from '../runtime/main/ipc/chats.js';
import { Worktrees } from '../runtime/main/worktrees/worktrees.js';
import { makeFolder } from './helpers/folder-of-chat.mjs';
import { NO_TOOL_SERVERS } from './helpers/no-tool-servers.mjs';

const AGENT = fileURLToPath(new URL('./helpers/fake-acp-agent.mjs', import.meta.url));
const run = promisify(execFile);
const CHECK = { command: 'npm test', isOn: true, protect: [], retries: 2 };

async function setUp(t, { isProject = true } = {}) {
    const place = await makeFolder(t, { 'a.txt': '1\n', 'sub/b.txt': 'b\n' });
    const { root, folder, options, recorder } = place;
    if (isProject) for (const args of [['init', '-q'], ['add', '-A'], ['commit', '-qm', 'one']]) await run('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: folder });
    const index = new ChatIndex(path.join(root, 'index.json'));
    const registry = new BackendRegistry();
    registry.useChats({ engineOf: (id) => index.get(id)?.engineId ?? null, enginesInUse: () => ['one', 'two'], settle: () => { } });
    const copies = path.join(root, 'copies');
    const worktrees = new Worktrees({ place: path.join(root, 'data', 'worktrees'), root: copies, data: path.join(root, 'data'), home: path.join(root, 'home'), env: process.env, index, debugLog() { } });
    const bus = new EventEmitter();
    const frames = [];
    for (const id of ['one', 'two']) {
        registry.registerEngine(new AcpBackend({ id, name: id.toUpperCase(), command: process.execPath, args: [AGENT] }, {
            send: (_channel, frame) => { frames.push(frame); bus.emit('frame'); }, askUser: async () => 'once',
            getStartFolder: async () => tmpdir(), getWorkingFolder: async (chatId) => index.get(chatId).folder, folderGuard: { allow: async () => true }, toolServers: NO_TOOL_SERVERS,
            savedSessions: { get: () => null, ids: () => [], set: async () => { } }, nameChat() { }, turnRecorder: worktrees.watch(recorder),
            env: process.env, version: '0.0.0', debugLog() { }
        }));
        place.stops.push(() => registry.getEngine(id).shutdown());
    }
    registry.registerEngine({ id: 'words', name: 'WORDS', initialize: async () => { }, isConnected: () => true });
    registry.registerEngine({ id: 'broken', name: 'BROKEN', initialize: async () => { }, isConnected: () => false, getNotReadyReason: () => 'BROKEN is not signed in.', getCapabilities: () => ({ usesFolder: true }) });

    const handlers = {};
    const getDefaultFolder = async () => folder;
    const deps = { index, messages: createChatFiles(path.join(root, 'messages')), images: createImageFiles(path.join(root, 'images')), registry, getDefaultFolder, worktrees, moving: new Set() };
    registerChatHandlers({ handle: (name, handler) => { handlers[name] = handler; } }, { sendToRenderer() { } }, () => { }, deps, { clear() { } });
    index.on('removed', ({ worktree }) => { if (worktree) void worktrees.letGo(worktree.id); });
    const checks = { known: {}, list() { return Object.entries(this.known).map(([chatId, check]) => ({ chatId, check, result: null })); }, async set(chatId, check) { this.known[chatId] = check; } };
    const comparisons = new Comparisons({ index, registry, checks, worktrees, getDefaultFolder });
    index.add({ id: 'start', title: 'New chat' });
    const send = async (chatId, message, runId) => {
        options.folders = { ...options.folders, [chatId]: index.get(chatId).folder };
        await registry.executeRequest({ method: 'chat.send', params: { sessionKey: chatId, message, idempotencyKey: runId } }, () => { });
        for (;;) {
            const end = frames.find(({ event, payload }) => event === 'chat' && payload.runId === runId && payload.state !== 'delta');
            if (end) return end.payload;
            await once(bus, 'frame', { signal: AbortSignal.timeout(20_000) });
        }
    };
    const until = async (isDone) => { for (let i = 0; i < 200 && !await isDone(); i++) await sleep(25); assert.ok(await isDone()); };
    const names = () => fs.readdir(copies).catch(() => []);
    return { ...place, index, worktrees, comparisons, checks, send, until, names, copies, call: (name, ...args) => handlers[`chats:${name}`]({}, ...args) };
}

const text = (folder, file) => fs.readFile(path.join(folder, file), 'utf8');

test('both copies have the same content, also when the project changes while they are made', async (t) => {
    const { worktrees, folder, write, read, names } = await setUp(t);
    await write({ 'a.txt': 'not committed\n', 'new.txt': 'n\n' });
    const making = worktrees.makeTwo(path.join(folder, 'sub'));
    while ((await names()).length === 0) await sleep(5);
    await write({ 'a.txt': 'later\n', 'new.txt': null });
    const two = await making;
    assert.notEqual(two[0].folder, two[1].folder);
    for (const { id, folder: inner } of two) {
        assert.deepEqual([path.basename(inner), await text(inner, '../a.txt'), await text(inner, '../new.txt')], ['sub', 'not committed\n', 'n\n']);
        const work = await worktrees.look(id);
        assert.deepEqual([work.project, work.hasWork], [folder, false], 'each belongs to the project, not to the other copy');
    }
    assert.equal(await read('a.txt'), 'later\n');
});

test('when one of two copies fails, neither stays', async (t) => {
    const { worktrees, folder, names } = await setUp(t);
    const build = worktrees.build.bind(worktrees);
    let count = 0;
    worktrees.build = (...args) => (++count === 2 ? Promise.reject(new Error('the disk is full')) : build(...args));
    await assert.rejects(worktrees.makeTwo(folder), /the disk is full/);
    assert.deepEqual([worktrees.list(), await names()], [[], []]);
    assert.equal((await run('git', ['worktree', 'list'], { cwd: folder })).stdout.trim().split('\n').length, 1);
});

test('two agents work apart, and the work of one comes back', async (t) => {
    const { comparisons, index, checks, worktrees, send, folder, read, call } = await setUp(t);
    checks.known.start = CHECK;
    const { ids: [left, right], problem } = await comparisons.start('start', ['one', 'two']);
    assert.equal(problem, null);
    assert.deepEqual([index.get(left).pair, index.get(right).pair], [{ with: right, side: 'left' }, { with: left, side: 'right' }]);
    assert.deepEqual([index.get(left).engineId, index.get(right).engineId, index.get(left).worktree.folder], ['one', 'two', folder]);
    assert.deepEqual([checks.known[left], checks.known[right]], [CHECK, CHECK]);
    await assert.rejects(call('place', left, { engineId: 'two' }), /one side of a comparison/);
    await assert.rejects(call('place', left, { folder }), /one side of a comparison/);

    await Promise.all([send(left, 'change {"a.txt":"left\\n"}', 'r1'), send(right, 'change {"a.txt":"right\\n","r.txt":"r\\n"}', 'r2')]);
    assert.equal(await read('a.txt'), '1\n');
    const [mine, other] = [await worktrees.look(index.get(left).worktree.id), await worktrees.look(index.get(right).worktree.id)];
    assert.deepEqual([mine.files.length, other.files.length], [1, 2]);
    await worktrees.bringBack(mine.id, mine.seen);
    assert.deepEqual([await read('a.txt'), await read('r.txt')], ['left\n', 'ENOENT']);

    const now = await worktrees.look(other.id);
    assert.equal(now.files.find((file) => file.path === 'a.txt').state, 'later', 'the other one cannot be written over it');
    await assert.rejects(worktrees.bringBack(now.id, now.seen));
    assert.equal(await read('a.txt'), 'left\n');
});

test('deleting one side ends the comparison, and a copy with work stays until the user says so', async (t) => {
    const { comparisons, index, worktrees, send, call, until } = await setUp(t);
    const { ids: [left, right] } = await comparisons.start('start', ['one', 'one']);
    const { id, folder } = { id: index.get(right).worktree.id, folder: index.get(right).folder };
    await send(right, 'change {"a.txt":"right\\n"}', 'r1');
    await call('remove', right);
    assert.equal(index.get(left).pair, undefined);
    await sleep(500);
    assert.equal(await text(folder, 'a.txt'), 'right\n');
    await worktrees.remove(id, (await worktrees.look(id)).seen);
    await call('remove', left);
    await until(() => worktrees.list().length === 0);
});

test('a comparison that cannot start leaves nothing behind', async (t) => {
    const { comparisons, index, worktrees, names } = await setUp(t);
    await assert.rejects(comparisons.start('start', ['one', 'broken']), /BROKEN is not signed in/);
    await assert.rejects(comparisons.start('start', ['one', 'words']), /cannot give WORDS a folder/);
    await assert.rejects(comparisons.start('gone', ['one', 'two']), /does not have this chat/);
    index.change('start', { started: true });
    await assert.rejects(comparisons.start('start', ['one', 'two']), /has started/);
    assert.deepEqual([index.list().length, worktrees.list(), await names()], [1, [], []]);

    const bare = await setUp(t, { isProject: false });
    await assert.rejects(bare.comparisons.start('start', ['one', 'two']), /not in a git project/);
    assert.equal(bare.index.list().length, 1);
});

test('a check that cannot be set is off on both sides, and the user hears why', async (t) => {
    const { comparisons, checks } = await setUp(t);
    checks.known.start = CHECK;
    checks.set = async () => { throw new Error("This is not in the chat's folder: dist"); };
    const { ids, problem } = await comparisons.start('start', ['one', 'two']);
    assert.match(problem, /check is not on in this comparison.*dist/);
    assert.equal(ids.length, 2);
});

test('a chat in a copy is compared in the project itself', async (t) => {
    const { comparisons, call, index, folder } = await setUp(t);
    await call('makeWorktree', 'start');
    const { ids: [left] } = await comparisons.start('start', ['one', 'two']);
    assert.equal(index.get(left).worktree.folder, folder);
});
