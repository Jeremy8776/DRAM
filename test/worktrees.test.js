/** Separate copies of a project: making one, what is only there, bringing it back, and never losing work. Real git. */
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

import { createFolderApprovals, findUnapproved } from '../runtime/main/engine/backends/folder-check.js';
import { Worktrees } from '../runtime/main/worktrees/worktrees.js';
import { makeFolder } from './helpers/folder-of-chat.mjs';

const run = promisify(execFile);
const IS_WINDOWS = process.platform === 'win32';
const exists = (file) => fs.lstat(file).then(() => true, () => false);

async function setUp(t, files = { 'a.txt': '1\n' }, { commit = true, name = 'work' } = {}) {
    const place = await makeFolder(t);
    const folder = path.join(place.root, name);
    await fs.mkdir(folder, { recursive: true });
    // The settings of whoever runs the tests must not count.
    const config = path.join(place.root, 'gitconfig');
    await fs.writeFile(config, '[user]\n\tname = t\n\temail = t@example.com\n');
    const git = async (...args) => (await run('git', ['-c', 'core.autocrlf=false', ...args], { cwd: folder, env: { ...process.env, GIT_CONFIG_GLOBAL: config } })).stdout;
    const gitIn = async (cwd, ...args) => (await run('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd })).stdout;
    await git('init', '-q');
    const write = (changes, where = folder) => place.write(changes, where);
    await write(files);
    if (commit) {
        await git('add', '-A');
        await git('commit', '-qm', 'one');
    }
    const chats = [];
    const data = path.join(place.root, 'data');
    const logs = [];
    const start = () => new Worktrees({
        place: path.join(data, 'worktrees'), root: path.join(place.root, 'copies here'), data, home: path.join(place.root, 'home'), env: process.env,
        index: { list: () => chats, get: (id) => chats.find((chat) => chat.id === id) ?? null }, debugLog: (...args) => logs.push(args.join(' '))
    });
    const worktrees = start();
    /** A chat in a new copy. */
    const open = async (id = 'c', from = folder) => {
        const made = await worktrees.make(from);
        const chat = { id, title: id, folder: made.folder };
        chats.push(chat);
        return { ...made, chat, leave: () => { chats.splice(chats.indexOf(chat), 1); } };
    };
    const read = (file, where = folder) => fs.readFile(path.join(where, file), 'utf8').catch((err) => err.code);
    return { ...place, folder, git, gitIn, write, read, chats, worktrees, start, open, logs, copies: path.join(place.root, 'copies here') };
}

const states = ({ files }) => Object.fromEntries(files.map(({ path: name, state }) => [name, state]));

test('a copy has the project as it is now, outside the project, and git sees the same edits there', async (t) => {
    const { folder, git, gitIn, write, open, read, worktrees } = await setUp(t, {
        'a.txt': 'one\r\ntwo\n', 'gone.txt': 'g\n', '.gitignore': 'kept.log\nbig/\n.env\n', 'sub/deep/b.txt': 'b\n', 'name with [x] ä.txt': 'ä\n'
    }, { name: 'My Project (1)' });
    await write({ 'kept.log': 'in git all the same\n' });
    await git('add', '-f', 'kept.log');
    await git('commit', '-qm', 'two');
    await write({ 'a.txt': 'one\r\n2\n', 'gone.txt': null, 'new.txt': 'n\n', 'big/x': 'x', '.env': 'KEY=1' });
    const before = await git('status', '--porcelain');
    const { folder: copy, id } = await open();
    assert.match(id, /^my-project-1-[0-9a-f]{6}$/);
    assert.equal(await gitIn(copy, 'status', '--porcelain'), before);
    assert.deepEqual([await read('a.txt', copy), await read('new.txt', copy), await read('kept.log', copy), await read('name with [x] ä.txt', copy)], ['one\r\n2\n', 'n\n', 'in git all the same\n', 'ä\n']);
    assert.deepEqual([await exists(path.join(copy, 'big')), await exists(path.join(copy, '.env')), await exists(path.join(copy, 'gone.txt'))], [false, false, false]);
    assert.equal(await git('status', '--porcelain'), before, 'the project stays as it was');
    assert.equal((await git('branch', '--list')).trim().split('\n').length, 1, 'no branch is added');
    assert.equal((await gitIn(copy, 'rev-parse', 'HEAD')), await git('rev-parse', 'HEAD'));
    assert.match(await git('worktree', 'list', '--porcelain'), /locked DRAM keeps a chat here/);
    assert.equal((await worktrees.look(id)).hasWork, false);
    assert.ok(!copy.startsWith(folder));
});

test('a folder inside a project gets the same folder in the copy', async (t) => {
    const { folder, open, read } = await setUp(t, { 'sub/b.txt': 'b\n', 'a.txt': 'a\n' });
    const { folder: copy } = await open('c', path.join(folder, 'sub'));
    assert.deepEqual([path.basename(copy), await read('b.txt', copy), await read('../a.txt', copy)], ['sub', 'b\n', 'a\n']);
});

test('ignored files that .worktreeinclude names come along, and nothing from behind a link', async (t) => {
    const { root, folder, write, open, read, worktrees } = await setUp(t, { '.gitignore': '.env*\npack/\ndoor\n', '.worktreeinclude': '.env.local\npack/\ndoor/\n' });
    await write({ '.env': 'no', '.env.local': 'yes', 'pack/a/i.js': 'i' });
    await write({ 'far.txt': 'far' }, path.join(root, 'outside'));
    await fs.symlink(path.join(root, 'outside'), path.join(folder, 'door'), 'junction');
    const { folder: copy, id } = await open();
    assert.deepEqual([await read('.env', copy), await read('.env.local', copy), await read('pack/a/i.js', copy), await read('door/far.txt', copy)], ['ENOENT', 'yes', 'i', 'ENOENT']);
    assert.equal((await worktrees.look(id)).hasWork, false);
});

test('nothing that the project holds runs when a copy is made, looked at or deleted', async (t) => {
    const { root, folder, git, write, worktrees, open } = await setUp(t, { '.gitattributes': '*.txt filter=evil\n', 'a.txt': '1\n' });
    const mark = path.join(root, 'ran').replaceAll('\\', '/');
    const command = `sh -c 'echo x >> "${mark}"; cat'`;
    for (const name of ['clean', 'smudge', 'process']) await git('config', `filter.evil.${name}`, command);
    await git('config', 'filter.evil.required', 'true');
    await git('config', 'core.fsmonitor', `sh -c 'echo monitor >> "${mark}"'`);
    await fs.mkdir(path.join(folder, '.git', 'hooks'), { recursive: true });
    for (const hook of ['post-checkout', 'post-index-change', 'reference-transaction']) await fs.writeFile(path.join(folder, '.git', 'hooks', hook), `#!/bin/sh\necho ${hook} >> "${mark}"\n`, { mode: 0o755 });
    await write({ 'a.txt': '2\n' });
    assert.equal(await worktrees.refusalOf(folder), null);
    const { id, folder: copy, leave } = await open();
    await write({ 'b.txt': 'b\n', 'a.txt': '3\n' }, copy);
    await worktrees.bringBack(id, (await worktrees.look(id)).seen);
    leave();
    await worktrees.remove(id, null);
    assert.equal(await exists(mark), false);
    // This one talks with git, and would wait for ever.
    await git('config', '--unset', 'filter.evil.process');
    await git('status');
    assert.equal(await exists(mark), true, 'without the guards it does run');
});

test('a folder that cannot have a copy says why', async (t) => {
    const { root, folder, worktrees, git, write } = await setUp(t, {}, { commit: false });
    assert.match(await worktrees.refusalOf(folder), /has no commit yet/);
    await assert.rejects(worktrees.make(folder), /has no commit yet/);
    const plain = path.join(root, 'plain');
    await fs.mkdir(plain);
    assert.match(await worktrees.refusalOf(plain), /not in a git project/);
    await write({ '.gitignore': 'build\n', 'build/x': 'x' });
    await git('add', '-A');
    await git('commit', '-qm', 'one');
    await assert.rejects(worktrees.make(path.join(folder, 'build')), /Git ignores this folder/);
    assert.deepEqual([worktrees.list(), (await git('worktree', 'list')).trim().split('\n').length], [[], 1], 'a failure leaves nothing behind');
    await git('config', 'core.sparseCheckout', 'true');
    assert.match(await worktrees.refusalOf(folder), /sparse checkout/);
});

test('work is brought back as edits, and only what comes later counts as new', async (t) => {
    const { git, gitIn, write, read, open, worktrees } = await setUp(t, { 'a.txt': '1\n', 'gone.txt': 'g\n', 'mine.txt': 'm\n' });
    await write({ 'a.txt': '1\nmine\n' });
    const { id, folder: copy } = await open();
    await write({ 'a.txt': '1\nmine\nagent\n', 'gone.txt': null, 'new/b.txt': 'b\n' }, copy);
    await write({ 'mine.txt': 'my own later edit\n' });
    const work = await worktrees.look(id);
    assert.deepEqual([states(work), work.hasWork], [{ 'a.txt': 'undone', 'gone.txt': 'undone', 'new/b.txt': 'undone' }, true]);
    assert.deepEqual((await worktrees.lines(id, 'a.txt')).lines.filter(({ type }) => type !== 'same').map(({ text }) => text), ['agent']);
    assert.equal((await worktrees.bringBack(id, work.seen)).done.length, 3);
    assert.deepEqual([await read('a.txt'), await read('gone.txt'), await read('new/b.txt'), await read('mine.txt')], ['1\nmine\nagent\n', 'ENOENT', 'b\n', 'my own later edit\n']);
    assert.match(await git('status', '--porcelain'), /^ M a\.txt\n D gone\.txt\n M mine\.txt\n\?\? new\/\n$/);
    assert.equal((await worktrees.look(id)).hasWork, false);

    await write({ 'a.txt': '1\nmine\nagent 2\n' }, copy);
    const more = await worktrees.look(id);
    assert.deepEqual(states(more), { 'a.txt': 'undone' });
    await worktrees.bringBack(id, more.seen);
    assert.equal(await read('a.txt'), '1\nmine\nagent 2\n');

    // A commit that no branch holds is work too, although its files are in the project.
    await gitIn(copy, 'add', '-A');
    await gitIn(copy, 'commit', '-qm', 'by the agent');
    assert.deepEqual([(await worktrees.look(id)).commits, (await worktrees.look(id)).hasWork], [1, true]);
    await gitIn(copy, 'branch', 'keep');
    assert.equal((await worktrees.look(id)).hasWork, false);
});

test('a file that changed on both sides stops everything, and so does a change after the look', async (t) => {
    const { write, read, open, worktrees } = await setUp(t, { 'a.txt': '1\n', 'b.txt': '1\n' });
    const { id, folder: copy } = await open();
    await write({ 'a.txt': 'agent\n', 'b.txt': 'agent\n' }, copy);
    const early = await worktrees.look(id);
    await write({ 'b.txt': 'me\n' });
    await assert.rejects(worktrees.bringBack(id, early.seen), /changed there just now/);
    assert.deepEqual([states(await worktrees.look(id)), await read('a.txt')], [{ 'a.txt': 'undone', 'b.txt': 'later' }, '1\n']);
    await write({ 'b.txt': '1\n' });
    await write({ 'a.txt': 'agent again\n' }, copy);
    await assert.rejects(worktrees.bringBack(id, early.seen), /changed there just now/);
    assert.equal(await read('a.txt'), '1\n');
});

test('a copy with work is deleted only for exactly the work that was seen', async (t) => {
    const { folder, git, write, open, worktrees, copies } = await setUp(t);
    const { id, folder: copy, leave } = await open();
    await write({ 'new.txt': 'n\n' }, copy);
    const { seen } = await worktrees.look(id);
    await assert.rejects(worktrees.remove(id, seen), /A chat still works/);
    leave();
    await worktrees.letGo(id);
    await assert.rejects(worktrees.remove(id, null), /changed there just now/);
    await write({ 'more.txt': 'm\n' }, copy);
    await assert.rejects(worktrees.remove(id, seen), /changed there just now/);
    assert.equal(await exists(path.join(copy, 'more.txt')), true);
    await worktrees.remove(id, (await worktrees.look(id)).seen);
    assert.deepEqual([await fs.readdir(copies), worktrees.list(), (await git('worktree', 'list')).trim().split('\n').length], [[], [], 1]);
    assert.ok(await exists(folder));
    await assert.rejects(worktrees.look(id), /does not have this separate copy/);
});

test('a copy without work goes with its last chat, and links in it are not followed', async (t) => {
    const { root, git, write, open, worktrees, chats, copies, read } = await setUp(t, { 'a.txt': '1\n', '.gitignore': 'door\n' });
    const { id, folder: copy, leave } = await open();
    await write({ 'far.txt': 'far' }, path.join(root, 'outside'));
    await fs.symlink(path.join(root, 'outside'), path.join(copy, 'door'), 'junction');
    chats.push({ id: 'second', title: 'second', folder: copy });
    leave();
    await worktrees.letGo(id);
    assert.deepEqual(worktrees.list().map((each) => each.chats), [['second']]);
    chats.length = 0;
    await worktrees.letGo(id);
    assert.deepEqual([worktrees.list(), await fs.readdir(copies), (await git('worktree', 'list')).trim().split('\n').length], [[], [], 1]);
    assert.equal(await read('far.txt', path.join(root, 'outside')), 'far');
});

test('nothing is brought back or deleted while an agent works there', async (t) => {
    const { folder, write, open, worktrees, chats, read } = await setUp(t);
    const { id, folder: copy, leave } = await open();
    const hooks = worktrees.watch({ before: async () => { }, after: async () => 1, goOn() { } });
    await write({ 'a.txt': '2\n' }, copy);
    const { seen } = await worktrees.look(id);
    chats.push({ id: 'other', title: 'other', folder });
    for (const chatId of ['c', 'other']) {
        await hooks.before(chatId, 't', () => false);
        await assert.rejects(worktrees.bringBack(id, seen), /An agent works there now/);
        assert.equal(await hooks.after('t'), 1);
    }
    await worktrees.bringBack(id, seen);
    assert.equal(await read('a.txt'), '2\n');

    // The chat was deleted while its agent still ends.
    await hooks.before('c', 't2', () => false);
    leave();
    const going = worktrees.letGo(id);
    await write({ 'last.txt': 'words\n' }, copy);
    await hooks.after('t2');
    await going;
    assert.equal(await read('last.txt', copy), 'words\n', 'what the agent wrote at the end is not lost');
});

test('on Windows a program that uses the copy stops the delete, and nothing is lost', { skip: !IS_WINDOWS }, async (t) => {
    const { open, worktrees, read, stops } = await setUp(t);
    const { id, folder: copy, leave } = await open();
    const user = spawn(process.execPath, ['-e', 'console.log("on"); setInterval(() => { }, 1000)'], { cwd: copy });
    stops.push(() => user.kill());
    await once(user.stdout, 'data');
    leave();
    await assert.rejects(worktrees.remove(id, null), /Another program still uses/);
    assert.equal(await read('a.txt', copy), '1\n');
    user.kill();
    await once(user, 'exit');
    await worktrees.remove(id, null);
    assert.equal(await exists(copy), false);
});

test('copies are known after a restart, and what a crash left half done is cleaned up', async (t) => {
    const { root, git, write, open, start, worktrees, copies } = await setUp(t);
    const kept = await open('kept');
    const empty = await open('empty');
    const half = await open('half');
    await write({ 'work.txt': 'w\n' }, kept.folder);
    [kept, empty, half].forEach(({ leave }) => leave());
    const file = path.join(root, 'data', 'worktrees', half.id, 'worktree.json');
    await fs.writeFile(file, JSON.stringify({ ...JSON.parse(await fs.readFile(file, 'utf8')), isReady: false }));
    await fs.mkdir(path.join(copies, 'old-abcdef.removed'));
    const again = start();
    await again.dropUnfinished();
    assert.deepEqual(again.list().map(({ id }) => id).sort(), [empty.id, kept.id].sort());
    await again.cleanUp();
    assert.deepEqual([again.list().map(({ id }) => id), await fs.readdir(copies)], [[kept.id], [kept.id]]);
    assert.equal((await git('worktree', 'list')).trim().split('\n').length, 2);
    assert.ok(worktrees);
});

test('a project that is gone keeps the work in its copy', async (t) => {
    const { root, folder, write, open, worktrees } = await setUp(t);
    const { id, folder: copy, leave } = await open();
    await write({ 'a.txt': '2\n' }, copy);
    await fs.rename(folder, path.join(root, 'moved'));
    leave();
    await worktrees.letGo(id);
    assert.equal(await exists(path.join(copy, 'a.txt')), true);
    assert.equal(worktrees.list().length, 1);
});

test('a file that the user approved in the project is not asked about again in a copy', async (t) => {
    const { folder, write, open, worktrees } = await setUp(t, { '.mcp.json': '{"a":1}' });
    const saved = {};
    const approvals = createFolderApprovals({ get: (key) => saved[key], set: async (key, value) => { saved[key] = value; } }, (file) => worktrees.originOf(file));
    const { folder: copy } = await open();
    const [found] = await findUnapproved(copy, approvals);
    assert.equal(found.file, path.join(copy, '.mcp.json'));
    await approvals.add({ [approvals.originOf(found.file)]: found.hash });
    assert.deepEqual([await findUnapproved(copy, approvals), await findUnapproved(folder, approvals)], [[], []]);
    await write({ '.mcp.json': '{"a":2}' }, copy);
    assert.deepEqual((await findUnapproved(copy, approvals)).map(({ isChanged }) => isChanged), [true]);
});
