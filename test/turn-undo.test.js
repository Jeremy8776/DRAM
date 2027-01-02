/** Undoing a turn. The user's own work must never be lost by it. */
import assert from 'node:assert/strict';
import { once, EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { AcpBackend } from '../runtime/main/engine/backends/acp-backend.js';
import { makeFolder } from './helpers/folder-of-chat.mjs';
import { NO_TOOL_SERVERS } from './helpers/no-tool-servers.mjs';

test('undo brings back every byte, whatever the project says about line ends and filters', async (t) => {
    const files = {
        '.gitattributes': '* text=auto eol=crlf\n*.id ident\n*.u working-tree-encoding=UTF-16\n*.lfs filter=lfs\n',
        'mixed.txt': 'a\r\nb\nc\r', 'x.id': '$Id$\n', 'x.u': 'plain', 'x.lfs': 'lfs', 'bin': Buffer.from([0, 255, 13, 10, 0]), 'empty': ''
    };
    const { folder, recorder, turn } = await makeFolder(t, files);
    await turn('t1', Object.fromEntries(Object.keys(files).map((name) => [name, 'spoiled\n'])));
    const { done, left } = await recorder.undo('a', 't1', null, {});
    assert.deepEqual([done.length, left], [Object.keys(files).length, []]);
    for (const [name, content] of Object.entries(files)) assert.deepEqual(await fs.readFile(path.join(folder, name)), Buffer.from(content), name);
});

test('undo deletes what is new with its empty folders, brings back what is gone, and can be taken back', async (t) => {
    const { folder, recorder, turn, read, states } = await makeFolder(t, { 'gone/deep/a.txt': 'a', 'edit.txt': '1' });
    await turn('t1', { gone: null, 'edit.txt': '2', 'new/deep/b.txt': 'b' });
    await recorder.undo('a', 't1', null, {});
    assert.deepEqual([await read('gone/deep/a.txt'), await read('edit.txt')], ['a', '1']);
    await assert.rejects(fs.stat(path.join(folder, 'new')), /ENOENT/);
    assert.deepEqual(Object.values(await states('t1')), ['undone', 'undone', 'undone']);
    assert.equal((await recorder.show('a', 't1')).canPutBack, 3);

    const { done } = await recorder.redo('a', 't1');
    assert.equal(done.length, 3);
    assert.deepEqual([await read('gone/deep/a.txt'), await read('edit.txt'), await read('new/deep/b.txt')], ['ENOENT', '2', 'b']);
    assert.equal((await recorder.show('a', 't1')).canPutBack, 0);
});

test('a file that changed after the turn is left alone', async (t) => {
    const { recorder, turn, write, read, states } = await makeFolder(t, { 'mine.txt': '1', 'other.txt': '1', 'gone.txt': '1' });
    await turn('t1', { 'mine.txt': '2', 'other.txt': '2', 'new.txt': 'n', 'gone.txt': null });
    await write({ 'mine.txt': 'my work', 'new.txt': 'my work too', 'gone.txt': 'made again' });
    assert.deepEqual(await states('t1'), { 'gone.txt': 'later', 'mine.txt': 'later', 'new.txt': 'later', 'other.txt': 'as-left' });
    const { done, left } = await recorder.undo('a', 't1', null, {});
    assert.deepEqual(done, ['other.txt']);
    assert.deepEqual(left.map((each) => each.path).sort(), ['gone.txt', 'mine.txt', 'new.txt']);
    assert.deepEqual(await Promise.all(['mine.txt', 'new.txt', 'gone.txt', 'other.txt'].map(read)), ['my work', 'my work too', 'made again', '1']);
});

test('later changes are overwritten only when the user saw exactly those, and then they can come back', async (t) => {
    const { recorder, turn, write, read } = await makeFolder(t, { 'mine.txt': '1' });
    await turn('t1', { 'mine.txt': '2' });
    await write({ 'mine.txt': 'my work' });
    const [{ seen }] = (await recorder.show('a', 't1')).files;
    await write({ 'mine.txt': 'my newer work' });
    assert.deepEqual((await recorder.undo('a', 't1', null, { 'mine.txt': seen })).done, []);
    assert.equal(await read('mine.txt'), 'my newer work');

    const [now] = (await recorder.show('a', 't1')).files;
    assert.deepEqual((await recorder.undo('a', 't1', null, { 'mine.txt': now.seen })).done, ['mine.txt']);
    assert.equal(await read('mine.txt'), '1');
    await recorder.redo('a', 't1');
    assert.equal(await read('mine.txt'), 'my newer work');
});

test('putting back leaves a file alone that changed after the undo, and keeps the rest for another try', async (t) => {
    const { recorder, turn, write, read } = await makeFolder(t, { 'a.txt': '1', 'b.txt': '1' });
    await turn('t1', { 'a.txt': '2', 'b.txt': '2' });
    await recorder.undo('a', 't1', null, {});
    await write({ 'a.txt': 'mine' });
    const { done, left } = await recorder.redo('a', 't1');
    assert.deepEqual([done, left.map((each) => each.path)], [['b.txt'], ['a.txt']]);
    assert.equal(await read('a.txt'), 'mine');
    assert.equal((await recorder.show('a', 't1')).canPutBack, 2);
});

test('one file can be undone, and a name that the turn did not change does nothing', async (t) => {
    const { recorder, turn, write, read } = await makeFolder(t, { 'a.txt': '1', 'b.txt': '1', 'c.txt': '1' });
    await turn('t1', { 'a.txt': '2', 'b.txt': '2' });
    await write({ 'c.txt': 'mine' });
    assert.deepEqual(await recorder.undo('a', 't1', ['b.txt', 'c.txt', '../x', '__proto__'], {}), { done: ['b.txt'], left: [] });
    assert.deepEqual([await read('a.txt'), await read('b.txt'), await read('c.txt')], ['2', '1', 'mine']);
});

test('a file that became a folder, and a folder that became a file, both go back', async (t) => {
    const { recorder, turn, read } = await makeFolder(t, { thing: 'file', 'box/a.txt': 'a' });
    await turn('t1', async () => { });
    await turn('t2', { thing: null, box: null, 'thing/in.txt': 'x' });
    await turn('t3', { box: 'file now' });
    await recorder.undo('a', 't3', null, {});
    const { left } = await recorder.undo('a', 't2', null, {});
    assert.deepEqual(left, []);
    assert.deepEqual([await read('thing'), await read('box/a.txt')], ['file', 'a']);
    await recorder.redo('a', 't2');
    assert.deepEqual([await read('thing/in.txt'), await read('box/a.txt')], ['x', 'ENOENT']);
});

test('nothing is written or deleted behind a link that came after the turn', async (t) => {
    const { root, folder, recorder, turn, write, states } = await makeFolder(t, { 'sub/a.txt': '1' });
    await turn('t1', { 'sub/a.txt': '2', 'sub/new.txt': '2' });
    await write({ 'a.txt': '2', 'new.txt': '2' }, path.join(root, 'outside'));
    await fs.rm(path.join(folder, 'sub'), { recursive: true });
    await fs.symlink(path.join(root, 'outside'), path.join(folder, 'sub'), 'junction');
    assert.deepEqual(Object.values(await states('t1')), ['blocked', 'blocked']);
    const { done, left } = await recorder.undo('a', 't1', null, {});
    assert.deepEqual([done, left.length], [[], 2]);
    assert.equal(await fs.readFile(path.join(root, 'outside', 'a.txt'), 'utf8'), '2');
    assert.equal(await fs.readFile(path.join(root, 'outside', 'new.txt'), 'utf8'), '2');
});

test('the newer of two turns on one file has to go first', async (t) => {
    const { recorder, turn, read } = await makeFolder(t, { 'a.txt': '1' });
    await turn('t1', { 'a.txt': '2' });
    await turn('t2', { 'a.txt': '3' });
    assert.deepEqual((await recorder.undo('a', 't1', null, {})).done, []);
    assert.equal(await read('a.txt'), '3');
    await recorder.undo('a', 't2', null, {});
    await recorder.undo('a', 't1', null, {});
    assert.equal(await read('a.txt'), '1');
});

// ---- Through an agent -------------------------------------------------------

const AGENT = fileURLToPath(new URL('./helpers/fake-acp-agent.mjs', import.meta.url));

function startAgent({ recorder, folder, news, stops }) {
    const bus = new EventEmitter();
    const sent = [];
    const saved = {};
    const backend = new AcpBackend({ id: 'fake', name: 'Fake', command: process.execPath, args: [AGENT], usageField: 'total' }, {
        send: (_channel, data) => { sent.push(data); bus.emit('sent'); },
        askUser: async () => null, getStartFolder: async () => folder, getWorkingFolder: async () => folder,
        folderGuard: { allow: async () => true }, toolServers: NO_TOOL_SERVERS,
        savedSessions: { get: (key) => saved[key] ?? null, ids: () => [], set: async (key, id) => { saved[key] = id; } },
        nameChat: () => { }, turnRecorder: recorder, lateQuietMs: 200, env: process.env, version: '0.0.0', debugLog: () => { }
    });
    stops.push(() => backend.shutdown());
    const request = (method, params) => new Promise((resolve, reject) => {
        backend.executeRequest({ type: 'req', id: '1', method, params }, (ok, data, error) => resolve({ ok, data, error })).catch(reject);
    });
    const until = async (find) => {
        for (let i = 0; i < 400; i++) {
            const found = await find();
            if (found) return found;
            await Promise.race([once(bus, 'sent'), new Promise((resolve) => setTimeout(resolve, 50))]);
        }
        throw new Error('It did not come.');
    };
    return {
        request, until,
        post: (kind, files, runId) => request('chat.send', { sessionKey: 'a', message: `${kind} ${JSON.stringify(files)}`, idempotencyKey: runId }),
        noted: (find) => until(() => news.find(find)),
        ended: (runId) => until(() => sent.find(({ event, payload }) => event === 'chat' && payload.runId === runId && payload.state !== 'delta'))
    };
}

test('a turn of an agent is copied, also when it is stopped, and its late work is a turn of its own', async (t) => {
    const place = await makeFolder(t, { 'a.txt': '1' });
    const { post, request, noted, until } = startAgent(place);
    await post('change', { 'a.txt': '2', 'b.txt': 'new' }, 'r1');
    assert.equal((await noted(({ id }) => id === 'r1')).files, 2);

    await post('change-wait', { 'a.txt': '3' }, 'r2');
    await until(async () => await place.read('a.txt') === '3');
    await assert.rejects(place.recorder.undo('a', 'r1', null, {}), /works in this folder now/);
    await request('chat.abort', { sessionKey: 'a', runId: 'r2' });
    assert.equal((await noted(({ id }) => id === 'r2')).files, 1);

    await post('change-late', { 'a.txt': '4' }, 'r3');
    const late = await noted(({ id }) => id.startsWith('late-'));
    assert.equal(late.files, 1);
    await until(async () => (await place.recorder.undo('a', late.id, null, {}).catch(() => null))?.done.length === 1);
    await place.recorder.undo('a', 'r2', null, {});
    await place.recorder.undo('a', 'r1', null, {});
    assert.deepEqual([await place.read('a.txt'), await place.read('b.txt')], ['1', 'ENOENT']);
});

test('a turn that is stopped while the folder is copied never reaches the agent', async (t) => {
    const place = await makeFolder(t, { 'a.txt': '1' });
    let goOn;
    const recorder = { before: () => new Promise((resolve) => { goOn = resolve; }), after: async () => { }, goOn: () => { } };
    const { post, request, ended, until } = startAgent({ ...place, recorder });
    await post('change', { 'a.txt': '2' }, 'r1');
    await until(() => goOn);
    const stopped = request('chat.abort', { sessionKey: 'a', runId: 'r1' });
    await new Promise((resolve) => setTimeout(resolve, 50));
    goOn();
    await stopped;
    assert.equal((await ended('r1')).payload.state, 'final');
    assert.equal(await place.read('a.txt'), '1');
});

test('a turn that DRAM did not live to end is recorded at the next start, and can be undone', async (t) => {
    const { root, recorder, makeRecorder, write, read, news } = await makeFolder(t, { 'a.txt': '1', 'gone.txt': 'g' });
    await recorder.before('a', 't1');
    await write({ 'a.txt': '2', 'new.txt': 'n', 'gone.txt': null });

    const next = makeRecorder();
    next.recover();
    await next.before('a', 't2');
    await write({ 'a.txt': '3' });
    await next.after('t2');
    assert.deepEqual(await next.takeCut(), [{ chatId: 'a', id: 't1', files: 3 }]);
    assert.deepEqual(await next.takeCut(), [], 'told once');
    assert.deepEqual((await next.list('a')).turns.map(({ id, files }) => [id, files]), [['t2', 1], ['t1', 3]], 'the next turn has only its own change');
    const { isCut, isMixed, isLate } = await next.show('a', 't1');
    assert.deepEqual([isCut, isMixed, isLate, (await next.show('a', 't2')).isCut], [true, false, false, false]);
    assert.deepEqual(news.map(({ id }) => id), ['t2']);

    await next.undo('a', 't2', null, {});
    await next.undo('a', 't1', null, {});
    assert.deepEqual(await Promise.all(['a.txt', 'new.txt', 'gone.txt'].map(read)), ['1', 'ENOENT', 'g']);
    const [store] = await fs.readdir(path.join(root, 'data', 'copies'));
    assert.ok(!(await fs.readdir(path.join(root, 'data', 'copies', store))).includes('open-turns.json'));
});

test('a turn that ended is not recorded again, and its copies survive a clean-up', async (t) => {
    const { root, recorder, makeRecorder, turn, write } = await makeFolder(t, { 'a.txt': '1' });
    await recorder.before('a', 'nothing');
    await turn('t1', { 'a.txt': '2' }, { chatId: 'b' });
    const [store] = await fs.readdir(path.join(root, 'data', 'copies'));
    const open = path.join(root, 'data', 'copies', store, 'open-turns.json');
    assert.deepEqual(JSON.parse(await fs.readFile(open, 'utf8')).turns.map(({ id }) => id), ['nothing']);
    // As if DRAM closed after it wrote the turn, and before it removed this note.
    const note = JSON.parse(await fs.readFile(open, 'utf8'));
    await fs.writeFile(open, JSON.stringify({ ...note, turns: [...note.turns, { ...note.turns[0], id: 't1', chatId: 'b' }, { id: 'bad' }] }));

    const next = makeRecorder();
    next.recover();
    await next.cleanUp();
    assert.deepEqual(await next.takeCut(), [{ chatId: 'a', id: 'nothing', files: 1 }]);
    assert.equal((await next.show('a', 'nothing')).isMixed, true, 'another chat worked there too');
    assert.deepEqual((await next.list('b')).turns.length, 1);
    await write({ 'a.txt': '3' });
    const last = makeRecorder();
    last.recover();
    assert.deepEqual(await last.takeCut(), []);
});

test('a cut off turn is dropped when its folder is gone, or when copies are turned off', async (t) => {
    const { folder, recorder, makeRecorder, write, options } = await makeFolder(t, { 'a.txt': '1' });
    await recorder.before('a', 't1');
    await write({ 'a.txt': '2' });
    await fs.rename(folder, `${folder}-moved`);
    const next = makeRecorder();
    next.recover();
    assert.deepEqual(await next.takeCut(), []);
    await fs.rename(`${folder}-moved`, folder);

    await next.before('a', 't2');
    await write({ 'a.txt': '3' });
    options.isOn = false;
    const off = makeRecorder();
    off.recover();
    assert.deepEqual(await off.takeCut(), []);
    options.isOn = true;
    const last = makeRecorder();
    last.recover();
    assert.deepEqual([await last.takeCut(), (await last.list('a')).turns], [[], []]);
});
