/** Looking at changes: parts of a file, all turns of a chat as one, and what the user has looked at. Uses the real git. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { readParts, statesOf } from '../runtime/main/checkpoints/parts.js';
import { ALL_TURNS } from '../runtime/shared/types/changes.js';
import { makeFolder } from './helpers/folder-of-chat.mjs';

const numbered = (count, changes = {}) => Array.from({ length: count }, (_, i) => changes[i + 1] ?? `line ${i + 1}\n`).join('');

test('a patch is read into its parts, also where a side has no lines', () => {
    const patch = 'diff --git a b\n--- a\n+++ b\n@@ -0,0 +1,2 @@\n+x\n+y\n@@ -4 +6 @@ here\n-old\n+new\n@@ -9,2 +10,0 @@\n-p\n-q\n\\ No newline at end of file\n';
    assert.deepEqual(readParts(patch), [
        { before: { at: 0, count: 0 }, after: { at: 0, count: 2 } },
        { before: { at: 3, count: 1 }, after: { at: 5, count: 1 } },
        { before: { at: 8, count: 2 }, after: { at: 10, count: 0 } }
    ]);
    assert.deepEqual(readParts(''), []);
});

test('a change right beside a part counts as a change to it', () => {
    const part = { before: { at: 3, count: 1 }, after: { at: 3, count: 1 } };
    const change = (at) => ({ before: { at, count: 1 }, after: { at, count: 1 } });
    assert.deepEqual([1, 2, 3, 4, 5].map((at) => statesOf([part], [change(3)], [change(at)])[0]), ['as-left', 'later', 'later', 'later', 'as-left']);
});

test('one part goes back and comes again, and the others stay, byte for byte', async (t) => {
    const before = numbered(30, { 5: 'five\r\n', 30: 'end without a line end' });
    const { recorder, turn, read } = await makeFolder(t, { 'a.txt': before });
    const after = numbered(30, { 5: 'FIVE\nand more\n', 15: '', 30: 'END' });
    await turn('t1', { 'a.txt': after });
    const look = () => recorder.lines('a', 't1', 'a.txt');
    const first = await look();
    assert.deepEqual(first.parts, ['as-left', 'as-left', 'as-left']);
    assert.deepEqual([...new Set(first.lines.map((line) => line.part))], [undefined, 0, 1, 2], 'the lines name the same parts');

    assert.deepEqual(await recorder.movePart('a', 't1', 'a.txt', 1, false, first.seen), { done: ['a.txt'], left: [] });
    assert.equal(await read('a.txt'), numbered(30, { 5: 'FIVE\nand more\n', 30: 'END' }));
    const second = await look();
    assert.deepEqual(second.parts, ['as-left', 'undone', 'as-left']);
    await recorder.movePart('a', 't1', 'a.txt', 2, false, second.seen);
    await recorder.movePart('a', 't1', 'a.txt', 0, false, (await look()).seen);
    assert.equal(await read('a.txt'), before);
    for (const part of [0, 1, 2]) await recorder.movePart('a', 't1', 'a.txt', part, true, (await look()).seen);
    assert.equal(await read('a.txt'), after);
});

test('the user\'s own lines stay when a part goes back, and a part that they changed is left alone', async (t) => {
    const { recorder, turn, write, read } = await makeFolder(t, { 'a.txt': numbered(30) });
    await turn('t1', { 'a.txt': numbered(30, { 10: 'ten\n', 20: 'twenty\n' }) });
    await write({ 'a.txt': numbered(30, { 1: 'mine\nmine too\n', 10: 'ten\n', 20: 'twenty, mine\n' }) });
    const { parts, seen } = await recorder.lines('a', 't1', 'a.txt');
    assert.deepEqual(parts, ['as-left', 'later']);
    const { left } = await recorder.movePart('a', 't1', 'a.txt', 1, false, seen);
    assert.match(left[0].why, /changed after the turn/);
    await recorder.movePart('a', 't1', 'a.txt', 0, false, seen);
    assert.equal(await read('a.txt'), numbered(30, { 1: 'mine\nmine too\n', 20: 'twenty, mine\n' }));
    assert.equal((await recorder.show('a', 't1')).files[0].state, 'later', 'the user\'s own work is in it');
});

test('a part is not moved in content that the user did not see, and a strange part is refused', async (t) => {
    const { recorder, turn, write, read } = await makeFolder(t, { 'a.txt': numbered(30) });
    await turn('t1', { 'a.txt': numbered(30, { 10: 'ten\n', 20: 'twenty\n' }) });
    const { seen } = await recorder.lines('a', 't1', 'a.txt');
    const mine = numbered(30, { 1: 'mine\n', 10: 'ten\n', 20: 'twenty\n' });
    await write({ 'a.txt': mine });
    assert.match((await recorder.movePart('a', 't1', 'a.txt', 0, false, seen)).left[0].why, /just now/);
    assert.match((await recorder.movePart('a', 't1', 'a.txt', 7, false, seen)).left[0].why, /no such part/);
    assert.match((await recorder.movePart('a', 't1', '../a.txt', 0, false, seen)).left[0].why, /no such part/);
    assert.equal(await read('a.txt'), mine);
});

test('with some parts undone, the whole file can still go back, and the last undo can be taken back', async (t) => {
    const { recorder, turn, read } = await makeFolder(t, { 'a.txt': numbered(30) });
    const after = numbered(30, { 10: 'ten\n', 20: 'twenty\n' });
    await turn('t1', { 'a.txt': after });
    await recorder.movePart('a', 't1', 'a.txt', 0, false, (await recorder.lines('a', 't1', 'a.txt')).seen);
    const shown = await recorder.show('a', 't1');
    const [file] = shown.files;
    assert.deepEqual([file.state, shown.canPutBack], ['partly', 1]);
    await recorder.undo('a', 't1', null, { 'a.txt': file.seen });
    assert.equal(await read('a.txt'), numbered(30));
    await recorder.redo('a', 't1');
    await recorder.redo('a', 't1');
    assert.equal(await read('a.txt'), after);
    assert.equal((await recorder.show('a', 't1')).canPutBack, 0);
});

test('a part that is put back by its own button leaves nothing to put back', async (t) => {
    const { recorder, turn } = await makeFolder(t, { 'a.txt': numbered(30) });
    await turn('t1', { 'a.txt': numbered(30, { 10: 'ten\n', 20: 'twenty\n' }) });
    for (const isBack of [false, true]) await recorder.movePart('a', 't1', 'a.txt', 0, isBack, (await recorder.lines('a', 't1', 'a.txt')).seen);
    const { canPutBack, files } = await recorder.show('a', 't1');
    assert.deepEqual([canPutBack, files[0].state], [0, 'as-left']);
});

test('a new file, a file that is not text and a single change have no parts', async (t) => {
    const { recorder, turn } = await makeFolder(t, { 'one.txt': '1\n2\n', bin: Buffer.from([0, 1]) });
    await turn('t1', { 'one.txt': '1\n3\n', bin: Buffer.from([0, 2]), 'new.txt': 'a\nb\n' });
    for (const file of ['one.txt', 'bin', 'new.txt']) assert.equal((await recorder.lines('a', 't1', file)).parts, undefined, file);
});

test('all turns of a chat are one change, without what only the user changed', async (t) => {
    const { recorder, turn, write, read, folder } = await makeFolder(t, { 'a.txt': '1', 'mine.txt': '1', 'back.txt': '1' });
    await turn('t1', { 'a.txt': '2', 'back.txt': '2', 'short.txt': 'x' });
    await write({ 'mine.txt': 'my work' });
    await turn('other', { 'theirs.txt': 'x' }, { chatId: 'b' });
    await turn('t2', { 'a.txt': '3', 'back.txt': '1', 'short.txt': null, 'new.txt': 'n' });
    const all = await recorder.show('a', ALL_TURNS);
    assert.deepEqual(all.files.map(({ path: name, state }) => [name, state]), [['a.txt', 'as-left'], ['new.txt', 'as-left']]);
    assert.deepEqual((await recorder.lines('a', ALL_TURNS, 'a.txt')).lines.map(({ type, text }) => [type, text]), [['removed', '1'], ['added', '3']]);

    await recorder.undo('a', ALL_TURNS, null, {});
    assert.deepEqual([await read('a.txt'), await read('mine.txt'), await read('theirs.txt')], ['1', 'my work', 'x']);
    await assert.rejects(fs.stat(path.join(folder, 'new.txt')), /ENOENT/);
    assert.deepEqual([(await recorder.show('a', ALL_TURNS)).canPutBack, (await recorder.show('a', 't2')).canPutBack], [2, 0], 'kept apart from the last turn');
    await recorder.redo('a', ALL_TURNS);
    assert.deepEqual([await read('a.txt'), await read('new.txt')], ['3', 'n']);
});

test('what the user looked at stays looked at, until a next turn changes it', async (t) => {
    const { recorder, turn, makeRecorder } = await makeFolder(t, { 'a.txt': '1', 'b.txt': '1' });
    const kept = async (id, by = recorder) => (await by.show('a', id)).files.filter((file) => file.isKept).map((file) => file.path);
    await turn('t1', { 'a.txt': '2', 'b.txt': '2' });
    await recorder.keep('a', 't1', ['a.txt'], true);
    assert.deepEqual([await kept('t1'), await kept(ALL_TURNS)], [['a.txt'], ['a.txt']]);
    await recorder.keep('a', ALL_TURNS, null, true);
    assert.deepEqual(await kept('t1', makeRecorder()), ['a.txt', 'b.txt'], 'it is saved');

    await turn('t2', { 'b.txt': '3' });
    assert.deepEqual([await kept('t1'), await kept('t2'), await kept(ALL_TURNS)], [['a.txt', 'b.txt'], [], ['a.txt']]);
    await recorder.keep('a', 't2', ['b.txt'], true);
    assert.deepEqual(await kept(ALL_TURNS), ['a.txt', 'b.txt']);
    await recorder.keep('a', ALL_TURNS, ['a.txt'], false);
    assert.deepEqual([await kept('t1'), await kept(ALL_TURNS)], [['b.txt'], ['b.txt']]);
});
