/** Branching in the main process, and the tree of chats: DRAM's record, the real git, and the saved list. */
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';

import { ChatIndex } from '../runtime/main/chats/chat-index.js';
import { createChatFiles } from '../runtime/main/engine/backends/chat-files.js';
import { createImageFiles } from '../runtime/main/engine/backends/image-files.js';
import { makeTree } from '../runtime/main/handover/chat-tree.js';
import { Handovers } from '../runtime/main/handover/handover.js';
import { branchText, splitAtTurn } from '../runtime/shared/chat-turns.js';
import { makeFolder } from './helpers/folder-of-chat.mjs';

const PIXEL = 'data:image/png;base64,iVBORw0KGgo=';
const user = (content, more = {}) => ({ role: 'user', content, ...more });
const agent = (content, more = {}) => ({ role: 'assistant', content, ...more });

async function setUp(t, files = { 'a.txt': '1\n' }) {
    const place = await makeFolder(t, files);
    const index = new ChatIndex(path.join(place.root, 'index.json'));
    const messages = createChatFiles(path.join(place.root, 'messages'));
    const images = createImageFiles(path.join(place.root, 'images'));
    const engine = { id: 'one', name: 'ONE', isConnected: () => true, getCapabilities: () => ({ usesFolder: true, canReview: true }) };
    const registry = { hasEngine: (id) => id === 'one', getEngine: () => engine, startEngine: async () => { } };
    const checks = [{ chatId: 'a', check: { isOn: true, command: 'npm test' }, result: { phase: 'passed', command: 'npm test', output: 'CHECKED' } }];
    const handovers = new Handovers({
        index, messages, images, registry, recorder: place.recorder, checks: { list: () => checks, set: async () => { } },
        getDefaultFolder: async () => place.folder, hide: (text) => text.replaceAll('s3cret', '(secret)')
    });
    const addChat = async (id, said, more = {}) => {
        index.add({ id, title: `Chat ${id}`, engineId: 'one', folder: place.folder, started: true, ...more });
        await messages.save(id, said);
    };
    return { ...place, index, messages, images, handovers, addChat };
}

const THREE = [user('Paint the door'), agent('PAINTED'), user('fix', { byDram: 'check' }), agent('FIXED'), user('Now the s3cret window'), agent('WINDOW'), user('And the roof'), agent('ROOF')];

test('what DRAM sent about a check belongs to the turn before it', () => {
    assert.deepEqual([0, 1, 2, 9].map((at) => splitAtTurn(THREE, at).kept.length), [0, 4, 6, 8]);
    assert.equal(splitAtTurn([{ role: 'note', content: '' }, ...THREE], 0).kept.length, 1);
    assert.equal(branchText('', '/plan it'), '/plan it', 'a command still works when nothing comes before it');
    assert.equal(branchText('told\n', 'x'), 'told\n\nThe user asks now:\n\nx');
});

test('a branch knows what was said before its point, and nothing after it', async (t) => {
    const { handovers, addChat, turn, messages } = await setUp(t);
    await turn('t1', { 'a.txt': '2\n' });
    await turn('t2', { 'late.txt': 'x\n' });
    const said = structuredClone(THREE);
    said[1].changes = { id: 't1', files: 1 };
    said[5].changes = { id: 't2', files: 1 };
    await addChat('a', said);
    const { text, request, leftOut } = await handovers.build('a', 'branch', 1);
    assert.equal(request, 'Now the (secret) window');
    for (const part of ['went back to an earlier point', '> Paint the door', 'PAINTED', 'FIXED', '- a.txt']) assert.ok(text.includes(part), part);
    assert.doesNotMatch(text, /WINDOW|window|roof|late\.txt|CHECKED|last request/i);
    assert.ok(leftOut.some((each) => each.includes('after this point (2 requests)')), leftOut.join('\n'));

    const end = await handovers.build('a', 'branch', 3);
    assert.equal(end.request, '');
    assert.ok(end.text.includes('ROOF') && end.text.includes('CHECKED'));

    const start = await handovers.build('a', 'branch', 0);
    assert.deepEqual(start, { text: '', leftOut: [], images: [], request: 'Paint the door' });
    await messages.save('a', []);
    assert.equal((await handovers.build('a', 'branch', 0)).request, '');
});

test('a branch of a branch has both, with the words that the user asked in between', async (t) => {
    const { handovers, addChat, index, messages } = await setUp(t);
    await addChat('a', THREE);
    const id = await handovers.start('a', 'branch', 'one', { at: 1, request: '\n  Use   blue instead, please, for all of the doors and the windows \nmore' });
    const made = index.get(id);
    assert.deepEqual(made.from, { chatId: 'a', kind: 'branch', at: 1 });
    assert.ok(made.title.startsWith('Use blue instead') && made.title.endsWith('…') && made.title.length <= 48, made.title);
    await messages.save(id, [user('BRIEF\n\nUse blue', { byDram: 'brief', asked: 'Use blue' }), agent('BLUE'), user('Then red'), agent('RED')]);
    const { text, request } = await handovers.build(id, 'branch', 1);
    for (const part of ['Paint the door', 'PAINTED', '> Use blue', 'BLUE']) assert.ok(text.includes(part), part);
    assert.doesNotMatch(text, /BRIEF|WINDOW|ROOF|RED/);
    assert.equal(request, 'Then red');
    assert.equal((await handovers.build(id, 'branch', 0)).request, 'Use blue');
    const whole = await handovers.build(id, 'continue');
    assert.ok(whole.text.includes('RED') && !/WINDOW|ROOF/.test(whole.text), 'what the first chat went on with is not part of it');
    assert.ok(!whole.leftOut.some((each) => each.includes('after this point')));
});

test('a hand-over remembers where it left the first chat', async (t) => {
    const { handovers, addChat, index, messages } = await setUp(t);
    await addChat('a', THREE.slice(0, 4));
    const id = await handovers.start('a', 'continue', 'one');
    assert.equal(index.get(id).from.at, 1);
    await messages.save('a', THREE);
    await messages.save(id, [user('BRIEF', { byDram: 'brief' }), agent('MINE')]);
    const { text } = await handovers.build(id, 'continue');
    assert.ok(text.includes('FIXED') && text.includes('MINE') && !/WINDOW|ROOF/.test(text));
});

test('the images of what the user asked go along, each one once', async (t) => {
    const { handovers, addChat, images } = await setUp(t);
    const name = await images.keep('a', PIXEL);
    await addChat('a', [user('[image]', { images: 1, imageFiles: [name] }), agent('A DOT')]);
    const first = await handovers.build('a', 'branch', 0);
    assert.deepEqual(first, { text: '', leftOut: [], images: [PIXEL], request: '' });
    await images.keep('b', PIXEL);
    await addChat('b', [user('BRIEF', { byDram: 'brief', asked: 'Bigger', images: 1, imageFiles: [name] }), agent('BIG')], { from: { chatId: 'a', kind: 'branch', at: 1 } });
    assert.equal((await handovers.build('b', 'continue')).images.length, 1);
});

test('a review has no branches, and a branch needs a point', async (t) => {
    const { handovers, addChat } = await setUp(t);
    await addChat('a', THREE);
    await addChat('r', [user('BRIEF', { byDram: 'brief' }), agent('BAD')], { from: { chatId: 'a', kind: 'review' } });
    await assert.rejects(handovers.build('r', 'branch', 1), /A review has no branches/);
    await assert.rejects(handovers.start('r', 'branch', 'one', { at: 1 }), /A review has no branches/);
    await assert.rejects(handovers.start('a', 'branch', 'one'), /from which point/);
});

test('the tree has every chat once, each under the turn where it began', async (t) => {
    const { handovers, addChat, index } = await setUp(t);
    await addChat('a', [...THREE, user('[image]', { images: 2 })]);
    await addChat('late', [user('BRIEF', { byDram: 'brief', asked: 'Use blue' }), agent('no', { failed: true })], { from: { chatId: 'a', kind: 'branch', at: 2 } });
    await addChat('old', [user('BRIEF', { byDram: 'brief' }), agent('ok')], { from: { chatId: 'a', kind: 'continue' } });
    await addChat('deep', [], { from: { chatId: 'late', kind: 'review', at: 7 }, engineId: 'gone', worktree: { id: 'w', folder: 'x' } });
    await addChat('other', [user('Something else')]);
    const { root, isStartGone } = await handovers.tree('deep');
    assert.equal(isStartGone, false);
    assert.deepEqual(root.turns, [
        { words: 'Paint the door', images: 0, isAnswered: true }, { words: 'Now the s3cret window', images: 0, isAnswered: true },
        { words: 'And the roof', images: 0, isAnswered: true }, { words: '', images: 2, isAnswered: false }
    ]);
    assert.deepEqual([root.id, root.kind, root.at, root.agentName], ['a', null, null, 'ONE']);
    assert.deepEqual(root.branches.map(({ id, at, kind }) => [id, at, kind]), [['late', 2, 'branch'], ['old', 4, 'continue']]);
    const [late, old] = root.branches;
    assert.deepEqual([late.turns, old.turns], [[{ words: 'Use blue', images: 0, isAnswered: false }], [{ words: '', images: 0, isAnswered: true }]]);
    assert.deepEqual(late.branches.map(({ id, at, agentName, isInCopy }) => [id, at, agentName, isInCopy]), [['deep', 1, null, true]], 'the chat above it was made shorter');

    index.remove('a');
    const rest = await handovers.tree('deep');
    assert.deepEqual([rest.root.id, rest.root.kind, rest.isStartGone], ['late', null, true]);
});

test('a damaged list or chat does not stop the tree', async () => {
    const chat = (id, from) => ({ id, title: id, engineId: null, folder: null, started: true, createdAt: 0, updatedAt: 0, from: { chatId: from, kind: 'branch', at: 0 } });
    const load = async (id) => { if (id === 'b') throw new Error('damaged'); return []; };
    const { root } = await makeTree('a', { chats: [chat('a', 'b'), chat('b', 'a')], load, nameOf: () => null });
    const ids = (node) => [node.id, ...node.branches.flatMap(ids)];
    assert.deepEqual(ids(root).sort(), ['a', 'b']);
    assert.equal(root.isUnreadable, true);
});
