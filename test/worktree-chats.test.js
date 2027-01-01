/** Chats in separate copies of a project: getting one, leaving it, reviews, and a real fake agent at work there. */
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
import { AcpBackend } from '../runtime/main/engine/backends/acp-backend.js';
import { BackendRegistry } from '../runtime/main/engine/backends/backend-registry.js';
import { createChatFiles } from '../runtime/main/engine/backends/chat-files.js';
import { createImageFiles } from '../runtime/main/engine/backends/image-files.js';
import { Handovers } from '../runtime/main/handover/handover.js';
import { registerChatHandlers, STILL_MAKING } from '../runtime/main/ipc/chats.js';
import { Worktrees } from '../runtime/main/worktrees/worktrees.js';
import { makeFolder } from './helpers/folder-of-chat.mjs';
import { NO_TOOL_SERVERS } from './helpers/no-tool-servers.mjs';

const AGENT = fileURLToPath(new URL('./helpers/fake-acp-agent.mjs', import.meta.url));
const run = promisify(execFile);

async function setUp(t, { isProject = true } = {}) {
    const place = await makeFolder(t, { 'a.txt': '1\n' });
    const { root, folder, options, recorder } = place;
    if (isProject) for (const args of [['init', '-q'], ['add', '-A'], ['commit', '-qm', 'one']]) await run('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: folder });
    const index = new ChatIndex(path.join(root, 'index.json'));
    const messages = createChatFiles(path.join(root, 'messages'));
    const registry = new BackendRegistry();
    const moving = new Set();
    registry.useChats({ engineOf: (id) => index.get(id)?.engineId ?? null, enginesInUse: () => ['one'], settle: () => { }, whyWait: (id) => (moving.has(id) ? STILL_MAKING : null) });
    const worktrees = new Worktrees({
        place: path.join(root, 'data', 'worktrees'), root: path.join(root, 'copies'), data: path.join(root, 'data'), home: path.join(root, 'home'), env: process.env, index, debugLog() { }
    });
    const getFolder = async (chatId) => index.get(chatId).folder ?? folder;
    const bus = new EventEmitter();
    const frames = [];
    registry.registerEngine(new AcpBackend({ id: 'one', name: 'ONE', command: process.execPath, args: [AGENT] }, {
        send: (_channel, frame) => { frames.push(frame); bus.emit('frame'); }, askUser: async () => 'once',
        getStartFolder: async () => tmpdir(), getWorkingFolder: getFolder, folderGuard: { allow: async () => true }, toolServers: NO_TOOL_SERVERS,
        savedSessions: { get: () => null, ids: () => [], set: async () => { } }, nameChat() { }, turnRecorder: worktrees.watch(recorder),
        env: process.env, version: '0.0.0', debugLog() { }
    }));
    place.stops.push(() => registry.getEngine('one').shutdown());
    const handlers = {};
    const deps = { index, messages, images: createImageFiles(path.join(root, 'images')), registry, getDefaultFolder: async () => folder, worktrees, moving };
    registerChatHandlers({ handle: (name, handler) => { handlers[name] = handler; } }, { sendToRenderer() { } }, () => { }, deps, { clear() { } });
    index.on('removed', ({ worktree }) => { if (worktree) void worktrees.letGo(worktree.id); });
    const call = (name, ...args) => handlers[`chats:${name}`]({}, ...args);
    const handovers = new Handovers({ ...deps, recorder, checks: { list: () => [] }, hide: (text) => text });
    const send = async (chatId, message, runId) => {
        await registry.executeRequest({ method: 'chat.send', params: { sessionKey: chatId, message, idempotencyKey: runId } }, () => { });
        for (;;) {
            const end = frames.find(({ event, payload }) => event === 'chat' && payload.runId === runId && payload.state !== 'delta');
            if (end) return end.payload;
            await once(bus, 'frame', { signal: AbortSignal.timeout(20_000) });
        }
    };
    /** Deleting goes on after the answer. */
    const until = async (isDone) => { for (let i = 0; i < 200 && !await isDone(); i++) await sleep(25); assert.ok(await isDone()); };
    return { ...place, index, messages, worktrees, call, handovers, send, until };
}

const there = (file) => fs.stat(file).then(() => true, () => false);

test('a chat gets a copy, its agent works there, and the project stays as it was', async (t) => {
    const { call, index, send, read, worktrees, folder, options } = await setUp(t);
    await call('create', 'c', 'New chat');
    assert.equal(await call('whyNoWorktree', 'c'), null);
    const { folder: copy, worktree } = await call('makeWorktree', 'c');
    assert.deepEqual([index.get('c').worktree, worktree.folder], [worktree, folder]);
    assert.equal((await call('makeWorktree', 'c')).worktree.id, worktree.id, 'a second press makes no second copy');
    index.change('c', { engineId: 'one' });
    options.folders = { c: copy };
    await send('c', 'change {"a.txt":"agent\\n","b.txt":"b\\n"}', 'r1');
    assert.deepEqual([await read('a.txt'), await read('b.txt')], ['1\n', 'ENOENT']);
    const work = await worktrees.look(worktree.id);
    assert.deepEqual(work.files.map(({ path: name }) => name).sort(), ['a.txt', 'b.txt']);
    await worktrees.bringBack(worktree.id, work.seen);
    assert.deepEqual([await read('a.txt'), await read('b.txt')], ['agent\n', 'b\n']);
});

test('no message goes out while the copy is made, so none can go to the project instead', async (t) => {
    const { call, index, send, read, folder } = await setUp(t);
    await call('create', 'c', 'New chat');
    index.change('c', { engineId: 'one' });
    const making = call('makeWorktree', 'c');
    await assert.rejects(send('c', 'change {"a.txt":"agent\\n"}', 'r1'), /still makes the separate copy/);
    await assert.rejects(call('place', 'c', { folder }), /still makes the separate copy/);
    await making;
    await send('c', 'change {"a.txt":"agent\\n"}', 'r2');
    assert.equal(await read('a.txt'), '1\n');

    const bare = await setUp(t, { isProject: false });
    await bare.call('create', 'c', 'New chat');
    await assert.rejects(bare.call('makeWorktree', 'c'), /not in a git project/);
    assert.equal(bare.index.get('c').worktree, undefined);
    await bare.call('place', 'c', { folder: bare.folder });
});

test('a chat leaves its copy for its own folder, and a started one stays', async (t) => {
    const { call, index, folder, until, write } = await setUp(t);
    await call('create', 'c', 'New chat');
    const first = await call('makeWorktree', 'c');
    await call('place', 'c', { folder });
    assert.deepEqual([index.get('c').worktree, index.get('c').folder], [undefined, folder]);
    await until(async () => !await there(first.folder));

    const second = await call('makeWorktree', 'c');
    await write({ 'mine.txt': 'm' }, second.folder);
    await call('place', 'c', { folder });
    await sleep(500);
    assert.ok(await there(path.join(second.folder, 'mine.txt')), 'work is kept');

    index.change('c', { started: true });
    await assert.rejects(call('makeWorktree', 'c'), /has started/);
});

test('a copy goes with an empty chat', async (t) => {
    const { call, until, worktrees } = await setUp(t);
    await call('create', 'c', 'New chat');
    const { folder: copy } = await call('makeWorktree', 'c');
    await call('remove', 'c');
    await until(async () => !await there(copy) && worktrees.list().length === 0);
});

test('a review gets its own copy, with the work that is not committed', async (t) => {
    const { call, index, messages, handovers, folder, write, read, worktrees } = await setUp(t);
    index.add({ id: 'a', title: 'Doors', engineId: 'one', folder, started: true });
    await messages.save('a', [{ role: 'user', content: 'Mend it' }]);
    await write({ 'a.txt': 'mended\n', 'new.txt': 'n\n' });
    const id = await handovers.start('a', 'review', 'one', { inNewWorktree: true });
    const review = index.get(id);
    assert.notEqual(review.folder, folder);
    assert.equal(review.worktree.folder, folder);
    assert.deepEqual([await fs.readFile(path.join(review.folder, 'a.txt'), 'utf8'), await fs.readFile(path.join(review.folder, 'new.txt'), 'utf8')], ['mended\n', 'n\n']);
    await write({ 'a.txt': 'an agent that does not ask\n' }, review.folder);
    assert.equal(await read('a.txt'), 'mended\n');

    // A chat that goes on from there works in the same copy, and keeps it from being deleted.
    await messages.save(id, [{ role: 'user', content: 'Look' }]);
    const next = index.get(await handovers.start(id, 'continue', 'one'));
    assert.deepEqual([next.folder, next.worktree], [review.folder, review.worktree]);
    await call('remove', id);
    assert.deepEqual(worktrees.list().map(({ chats }) => chats), [['Doors']]);
    const same = index.get(await handovers.start('a', 'review', 'one'));
    assert.deepEqual([same.folder, same.worktree], [folder, undefined]);
});
