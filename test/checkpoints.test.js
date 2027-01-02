/** Copies of a chat's folder before and after each turn: what is copied, what is not, and how they are cleaned up. */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';

import { moveRuleDown } from '../runtime/main/checkpoints/ignore-rules.js';
import { refusal, sameButForCase } from '../runtime/main/checkpoints/limits.js';
import { makeFolder } from './helpers/folder-of-chat.mjs';

const run = promisify(execFile);
const git = (cwd, ...args) => run('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd });
const DAY = 24 * 60 * 60 * 1000;

test('a turn is noted with the files that it added, changed and deleted', async (t) => {
    const { recorder, turn, news } = await makeFolder(t, { 'keep.txt': 'k', 'edit.txt': 'one\ntwo\n', 'gone.txt': 'g\n', 'a[1].txt': 'x\n', 'a1.txt': 'x\n' });
    await turn('t1', { 'edit.txt': 'one\n2\nthree\n', 'gone.txt': null, 'sub/näw file.txt': 'n\n', 'a[1].txt': 'y\n', 'a1.txt': 'z\n' });
    assert.deepEqual(news, [{ chatId: 'a', id: 't1', files: 5 }]);
    const { files, isMixed, isLate, canPutBack } = await recorder.show('a', 't1');
    assert.deepEqual(files.map(({ path: name, kind, added, removed, state }) => [name, kind, added, removed, state]).sort(), [
        ['a1.txt', 'changed', 1, 1, 'as-left'], ['a[1].txt', 'changed', 1, 1, 'as-left'], ['edit.txt', 'changed', 2, 1, 'as-left'],
        ['gone.txt', 'deleted', 0, 1, 'as-left'], ['sub/näw file.txt', 'added', 1, 0, 'as-left']
    ]);
    assert.deepEqual([isMixed, isLate, canPutBack], [false, false, 0]);
    assert.deepEqual((await recorder.lines('a', 't1', 'edit.txt')).lines, [
        { type: 'same', text: 'one', before: 1, after: 1 }, { type: 'removed', text: 'two', before: 2, part: 0 },
        { type: 'added', text: '2', after: 2, part: 0 }, { type: 'added', text: 'three', after: 3, part: 0 }
    ]);
    assert.deepEqual((await recorder.lines('a', 't1', 'a[1].txt')).lines.map(({ text }) => text), ['x', 'y'], 'the name is not a pattern');
    assert.deepEqual((await recorder.list('a')).turns.map(({ id, files: count }) => [id, count]), [['t1', 5]]);
});

test('the user is told that a turn waits for its copy, and only when that takes long', async (t) => {
    const { makeRecorder, turn } = await makeFolder(t, { 'a.txt': 'a' });
    const told = [];
    const tellCopying = (each) => told.push(each);
    await turn('t1', {}, { by: makeRecorder({ tellCopying, sayAfterMs: 60_000 }) });
    assert.deepEqual(told, []);
    await turn('t2', () => { assert.equal(told.at(-1).isCopying, false, 'the wait is over before the agent starts'); }, { by: makeRecorder({ tellCopying, sayAfterMs: 0 }) });
    assert.deepEqual(told, [{ chatId: 'a', id: 't2', isCopying: true }, { chatId: 'a', id: 't2', isCopying: false }]);
});

test('a turn that changed nothing is not noted, and only its own chat sees a turn', async (t) => {
    const { recorder, turn, news } = await makeFolder(t, { 'a.txt': 'a' });
    await turn('t1', {});
    await turn('t2', { 'a.txt': 'b' });
    assert.deepEqual(news.map(({ id }) => id), ['t2']);
    assert.deepEqual(await recorder.list('b'), { turns: [], problem: null });
    await assert.rejects(recorder.show('b', 't2'), /does not have the copies/);
    await assert.rejects(recorder.undo('b', 't2', null, {}), /does not have the copies/);
});

test('the project, its git history and its settings are not touched', async (t) => {
    const { folder, recorder, turn, write } = await makeFolder(t, { 'a.txt': 'a\n' });
    await git(folder, 'init', '-q');
    await git(folder, 'add', '.');
    await git(folder, 'commit', '-qm', 'one');
    await write({ 'staged.txt': 's' });
    await git(folder, 'add', '.');
    const all = async () => {
        const entries = await fs.readdir(path.join(folder, '.git'), { recursive: true, withFileTypes: true });
        return Promise.all(entries.filter((each) => each.isFile()).map(async (each) => {
            const file = path.join(each.parentPath, each.name);
            return [file, (await fs.readFile(file)).toString('base64')];
        }));
    };
    const before = await all();
    await turn('t1', { 'a.txt': 'b\n' });
    await recorder.undo('a', 't1', null, {});
    assert.deepEqual(await all(), before);
});

test('an edit in the same second as the copy is seen, also when another file is deleted', async (t) => {
    const { folder, recorder, turn, write } = await makeFolder(t, { 'a.txt': '1', 'gone.txt': '1' });
    const second = Math.floor(Date.now() / 1000) + 2;
    const mark = () => fs.utimes(path.join(folder, 'a.txt'), second, second);
    await mark();
    await turn('t1', async () => {
        // Git compares whole seconds. By now its list must be newer than the file.
        await sleep((second + 1) * 1000 - Date.now());
        await write({ 'a.txt': '2', 'gone.txt': null });
        await mark();
    });
    assert.deepEqual((await recorder.show('a', 't1')).files.map((file) => file.path), ['a.txt', 'gone.txt']);
});

test('ignored files, packages, other projects and links are left out', async (t) => {
    const { root, folder, recorder, turn, write } = await makeFolder(t, {
        '.gitignore': '*.log\n/secret/\n', 'a.log': '1', 'secret/key': '1', 'node_modules/p/i.js': '1', 'a.txt': '1', 'inner/b.txt': '1'
    });
    await write({ 'far.txt': 'far' }, path.join(root, 'outside'));
    await fs.symlink(path.join(root, 'outside'), path.join(folder, 'door'), 'junction');
    await git(path.join(folder, 'inner'), 'init', '-q');
    await turn('t1', async () => {
        await write({ 'a.log': '2', 'secret/key': '2', 'node_modules/p/i.js': '2', 'a.txt': '2', 'inner/b.txt': '2' });
        await write({ 'far.txt': 'changed' }, path.join(root, 'outside'));
    });
    const { files, notCopied } = await recorder.show('a', 't1');
    assert.deepEqual(files.map((file) => file.path), ['a.txt']);
    assert.ok(notCopied.includes('inner/'), String(notCopied));
    // Git walks through a Windows junction, so DRAM leaves it out. Elsewhere the link itself is copied, and not what is behind it.
    assert.deepEqual(notCopied.filter((each) => each.startsWith('door')), process.platform === 'win32' ? ['door/'] : []);
});

test('a file that is too large is named, and not shown as a change', async (t) => {
    const { recorder, turn } = await makeFolder(t, { 'a.txt': '1', 'grows.bin': 'small' });
    await turn('t1', { 'a.txt': '2', 'grows.bin': Buffer.alloc(20_000_001) });
    const { files, notCopied } = await recorder.show('a', 't1');
    assert.deepEqual(files.map((file) => file.path), ['a.txt']);
    assert.deepEqual(notCopied, ['grows.bin']);
});

test('rules from the folders above count in a folder inside a project', async (t) => {
    const { root, folder, options, recorder, turn, write } = await makeFolder(t, { '.gitignore': '*.tmp\napp/out/\nother/x\n', 'app/a.txt': '1' });
    await git(folder, 'init', '-q');
    options.folders.a = path.join(folder, 'app');
    await turn('t1', () => write({ 'app/a.txt': '2', 'app/b.tmp': '1', 'app/out/c.txt': '1', 'other.txt': '1' }));
    assert.deepEqual((await recorder.show('a', 't1')).files.map((file) => file.path), ['a.txt']);
    assert.ok(root);
});

test('a rule is moved down only as far as it is about the folder', () => {
    const cases = [
        ['*.log', 'app', '*.log'], ['out/', 'app', 'out/'], ['/app/out', 'app', '/out'], ['app/out/', 'app', '/out/'], ['!app/keep', 'app', '!/keep'],
        ['/other/x', 'app', null], ['app/', 'app/sub', 'app/'], ['/app', 'app', null], ['/app/', 'app', null], ['**/x/y', 'app', '**/x/y'],
        ['a*/b/c', 'app/b', '/c'], ['# note', 'app', null], ['', 'app', null], ['[a]pp/x', 'app', null], ['app/**/x', 'app/sub', '**/x']
    ];
    for (const [rule, inner, wanted] of cases) assert.equal(moveRuleDown(rule, inner), wanted, `${rule} in ${inner}`);
});

test('no copies are made of a home folder, a drive, or DRAM\'s own data, and the user is told why', async (t) => {
    const at = (...parts) => path.resolve('/', ...parts);
    const places = { home: at('users', 'me'), data: at('users', 'me', 'data', 'dram') };
    assert.match(refusal(at(), places), /whole drive/);
    assert.match(refusal(at('users'), places), /home folder/);
    assert.match(refusal(at('users', 'me'), places), /home folder/);
    assert.match(refusal(at('users', 'me', 'data'), places), /own data/);
    assert.match(refusal(at('users', 'me', 'data', 'dram', 'x'), places), /own data/);
    assert.equal(refusal(at('users', 'me', 'work'), places), null);
    assert.equal(refusal(at('users', 'meat'), places), null);

    const { root, options, recorder, turn, news } = await makeFolder(t);
    options.folders.a = root;
    await turn('t1', {});
    assert.match(news[0].problem, /own data|home folder/);
    assert.match((await recorder.list('a')).problem, /own data|home folder/);
});

test('without git, or with copies turned off, a turn goes on and says why it cannot be undone', async (t) => {
    const { options, news, turn, makeRecorder, recorder } = await makeFolder(t, { 'a.txt': '1' });
    await turn('t1', { 'a.txt': '2' }, { by: makeRecorder({ env: { PATH: '', Path: '' } }) });
    assert.match(news[0].problem, /needs git/);
    options.isOn = false;
    await turn('t2', { 'a.txt': '3' });
    assert.match(news[1].problem, /turned off/);
    assert.match((await recorder.list('a')).problem, /turned off in Settings/);
});

test('a folder that takes too long is not tried again, and a stop ends the wait', async (t) => {
    const { news, turn, makeRecorder } = await makeFolder(t, { 'a.txt': '1' });
    const slow = makeRecorder({ timeoutMs: 0 });
    await turn('t1', { 'a.txt': '2' }, { by: slow });
    assert.match(news[0].problem, /took too long/);
    assert.match((await slow.list('a')).problem, /took too long/);
    const stopped = makeRecorder();
    await stopped.before('a', 't2', () => true);
    await stopped.after('t2');
});

test('two chats that work in one folder at the same time are both marked', async (t) => {
    const { folder, options, recorder, write } = await makeFolder(t, { 'a.txt': '1', 'sub/b.txt': '1' });
    options.folders.b = path.join(folder, 'sub');
    await recorder.before('a', 't1');
    await recorder.before('b', 't2');
    await write({ 'a.txt': '2', 'sub/b.txt': '2' });
    await recorder.after('t1');
    await assert.rejects(recorder.undo('a', 't1', null, {}), /works in this folder now/);
    await recorder.after('t2');
    assert.equal((await recorder.show('a', 't1')).isMixed, true);
    assert.equal((await recorder.show('b', 't2')).isMixed, true);
    await recorder.before('a', 't3');
    await write({ 'a.txt': '3' });
    await recorder.after('t3');
    assert.equal((await recorder.show('a', 't3')).isMixed, false);
});

test('work that goes on after a turn is noted from where the turn ended', async (t) => {
    const { recorder, turn, write, read } = await makeFolder(t, { 'a.txt': '1' });
    await turn('t1', { 'a.txt': '2' });
    recorder.goOn('a', 'late-1');
    await write({ 'a.txt': '3' });
    // The next message ends the late work, and nobody waits for that.
    void recorder.after('late-1');
    await turn('t2', { 'a.txt': '4' });
    assert.deepEqual((await recorder.list('a')).turns.map(({ id }) => id), ['t2', 'late-1', 't1']);
    assert.equal((await recorder.show('a', 'late-1')).isLate, true);
    await recorder.undo('a', 't2', null, {});
    await recorder.undo('a', 'late-1', null, {});
    assert.equal(await read('a.txt'), '2');
});

test('another start of DRAM knows the same turns', async (t) => {
    const { turn, makeRecorder, read } = await makeFolder(t, { 'a.txt': '1' });
    await turn('t1', { 'a.txt': '2' });
    const again = makeRecorder();
    assert.equal((await again.list('a')).turns.length, 1);
    await again.undo('a', 't1', null, {});
    assert.equal(await read('a.txt'), '1');
});

test('old turns are cleaned up, and what the others need stays', async (t) => {
    const { root, turn, write, read, makeRecorder } = await makeFolder(t, { 'a.txt': '1' });
    let now = 0;
    const recorder = makeRecorder({ now: () => now });
    const big = Buffer.from(Array.from({ length: 300_000 }, (_, i) => (i * 7919) % 251));
    await turn('old', { 'big.bin': big }, { by: recorder });
    await write({ 'big.bin': null });
    now = 20 * DAY;
    await turn('new', { 'a.txt': '2' }, { by: recorder });
    await recorder.undo('a', 'new', null, {});
    const full = await recorder.size();
    now = 40 * DAY;
    await recorder.cleanUp();
    assert.deepEqual((await recorder.list('a')).turns.map(({ id }) => id), ['new']);
    assert.ok(await recorder.size() < full, 'the large file is gone');
    await recorder.redo('a', 'new');
    assert.equal(await read('a.txt'), '2');
    // The folder can still be copied after that.
    await turn('next', { 'a.txt': '5' }, { by: recorder });
    await recorder.undo('a', 'next', null, {});
    assert.equal(await read('a.txt'), '2');
    now = 100 * DAY;
    await recorder.cleanUp();
    assert.deepEqual(await fs.readdir(path.join(root, 'data', 'copies')), []);
});

test('a deleted chat takes its turns with it, and deleting all copies leaves the files alone', async (t) => {
    const { folder, recorder, turn, read } = await makeFolder(t, { 'a.txt': '1' });
    await turn('t1', { 'a.txt': '2' });
    await turn('t2', { 'a.txt': '3' }, { chatId: 'b' });
    await recorder.forgetChat(folder, 'a');
    assert.equal((await recorder.list('a')).turns.length, 0);
    assert.equal((await recorder.list('b')).turns.length, 1);
    await recorder.deleteAll();
    assert.equal(await recorder.size(), 0);
    assert.deepEqual((await recorder.list('b')).turns, []);
    assert.equal(await read('a.txt'), '3');
    await turn('t3', { 'a.txt': '4' });
    assert.equal((await recorder.list('a')).turns.length, 1);
});

test('names that differ only in their case are found on a computer that sees them as one', () => {
    assert.deepEqual([...sameButForCase(['a/B.txt', 'a/b.txt', 'c'], true)], ['a/B.txt', 'a/b.txt']);
    assert.equal(sameButForCase(['a/B.txt', 'a/b.txt'], false).size, 0);
});
