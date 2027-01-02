/** Handing work over in the main process: DRAM's record, the real git, and two fake agents. */
import assert from 'node:assert/strict';
import { once, EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { ChatIndex } from '../runtime/main/chats/chat-index.js';
import { AcpBackend } from '../runtime/main/engine/backends/acp-backend.js';
import { BackendRegistry } from '../runtime/main/engine/backends/backend-registry.js';
import { createChatFiles } from '../runtime/main/engine/backends/chat-files.js';
import { createImageFiles } from '../runtime/main/engine/backends/image-files.js';
import { MAX_IMAGES, MAX_LETTERS } from '../runtime/main/handover/brief-images.js';
import { Handovers } from '../runtime/main/handover/handover.js';
import { withReviewRules } from '../runtime/main/handover/review-rules.js';
import { registerChatHandlers } from '../runtime/main/ipc/chats.js';
import { makeFolder } from './helpers/folder-of-chat.mjs';
import { NO_TOOL_SERVERS } from './helpers/no-tool-servers.mjs';

const AGENT = fileURLToPath(new URL('./helpers/fake-acp-agent.mjs', import.meta.url));
const user = (content, more = {}) => ({ role: 'user', content, ...more });
const agent = (content, more = {}) => ({ role: 'assistant', content, ...more });

async function setUp(t, files = { 'a.txt': '1\n' }) {
    const place = await makeFolder(t, files);
    const index = new ChatIndex(path.join(place.root, 'index.json'));
    const messages = createChatFiles(path.join(place.root, 'messages'));
    const images = createImageFiles(path.join(place.root, 'images'));
    const registry = new BackendRegistry();
    registry.useChats({ engineOf: (id) => index.get(id)?.engineId ?? null, enginesInUse: () => ['one', 'two'], settle: () => { } });
    const bus = new EventEmitter();
    const frames = [];
    const asked = [];
    const answer = { choice: 'once' };
    const take = (_channel, frame) => { frames.push(frame); bus.emit('frame'); };
    const addAgent = (id) => registry.registerEngine(new AcpBackend({ id, name: id.toUpperCase(), command: process.execPath, args: [AGENT] }, {
        send: take,
        askUser: withReviewRules(async (question) => { asked.push(question); return answer.choice; }, {
            isReview: (chatId) => index.get(chatId)?.from?.kind === 'review',
            tell: (chatId, text) => take('', { note: text, chatId })
        }),
        getStartFolder: async () => tmpdir(), getWorkingFolder: async (chatId) => index.get(chatId).folder,
        folderGuard: { allow: async () => true }, toolServers: NO_TOOL_SERVERS,
        savedSessions: { get: () => null, ids: () => [], set: async () => { } }, nameChat() { },
        env: process.env, version: '0.0.0', debugLog() { }
    }));
    ['one', 'two'].forEach(addAgent);
    place.stops.push(() => Promise.all(registry.getRegisteredEngines().map((engine) => engine.shutdown())));
    registry.registerEngine({ id: 'own', name: 'Own tools', getCapabilities: () => ({ tools: 'own' }), initialize: async () => { }, shutdown: async () => { }, isConnected: () => true });
    let checks = [];
    const set = { done: [], problem: '' };
    const handovers = new Handovers({
        index, messages, images, registry, recorder: place.recorder, checks: { list: () => checks, set: async (...args) => { if (set.problem) throw new Error(set.problem); set.done.push(args); } }, getDefaultFolder: async () => place.folder, hide: (text) => text.replaceAll('s3cret', '(secret)')
    });
    const addChat = async (id, said, more = {}) => {
        index.add({ id, title: 'Doors', engineId: 'one', folder: place.folder, started: true, ...more });
        await messages.save(id, said);
    };
    const send = async (chatId, message, runId = 'r', attachments = undefined) => {
        await registry.executeRequest({ method: 'chat.send', params: { sessionKey: chatId, message, attachments, idempotencyKey: runId } }, () => { });
        for (;;) {
            const end = frames.find(({ event, payload }) => event === 'chat' && payload.runId === runId && payload.state !== 'delta');
            if (end) return end.payload.message.content[0].text;
            await once(bus, 'frame', { signal: AbortSignal.timeout(20_000) });
        }
    };
    return { ...place, index, messages, images, registry, handovers, frames, asked, answer, addChat, send, set, setChecks: (all) => { checks = all; } };
}

test('a brief has what differs now from before the work, and not what the user changed elsewhere', async (t) => {
    const { handovers, addChat, turn, write } = await setUp(t, { 'a.txt': '1\n', 'mine.txt': '1\n', 'back.txt': '1\n' });
    await addChat('a', [user('Mend it'), agent('Mended')]);
    await turn('t1', { 'a.txt': '2\n', 'back.txt': '2\n', 'new.txt': 'n\n' });
    await write({ 'mine.txt': 'my own\n', 'back.txt': '1\n' });
    await turn('t2', { 'a.txt': '3\n' });
    const { text } = await handovers.build('a', 'review');
    assert.match(text, /- a\.txt \(\+1 -1\)\n- new\.txt \(new, \+1 -0\)/);
    assert.ok(text.includes('@@ -1 +1 @@\n-1\n+3'));
    assert.doesNotMatch(text, /mine\.txt|back\.txt|Mended/);
});

test('files that hold secrets are named only, and the secrets of tool servers are hidden', async (t) => {
    const { handovers, addChat, turn } = await setUp(t);
    await addChat('a', [user('Use s3cret'), agent('ok')]);
    await turn('t1', { '.env': 'KEY=abc\n', 'conf/server.pem': 'PRIVATE\n', 'a.txt': 's3cret\n' });
    const { text, leftOut } = await handovers.build('a', 'review');
    assert.doesNotMatch(text, /KEY=abc|PRIVATE|s3cret/);
    assert.ok(text.includes('- .env (new') && text.includes('+(secret)'));
    assert.equal(leftOut.filter((each) => each.includes('can hold secrets')).length, 2);
});

test('without copies the report of the agent stands in, and it says so', async (t) => {
    const { handovers, addChat, options } = await setUp(t);
    const parts = [{ type: 'tool', id: 'x', name: 'edit', status: 'completed' }, { type: 'diff', toolId: 'x', path: 'C:\\w\\a.txt', oldText: '1', newText: '2' }];
    await addChat('a', [user('Mend it'), agent('ok', { parts, changes: { id: 'gone', files: 1 } })]);
    for (const isOn of [true, false]) {
        options.isOn = isOn;
        const { text, leftOut } = await handovers.build('a', 'fresh');
        assert.ok(text.includes('Files that the agent said it changed:\n- C:/w/a.txt (+1 -1)') && text.includes('-1\n+2'));
        assert.ok(leftOut.some((each) => each.startsWith('Changes that the agent did not report')));
    }
});

test('a chat that came from another one is read with it, without the brief between them', async (t) => {
    const { handovers, addChat, turn, index, messages } = await setUp(t);
    await addChat('a', [user('Mend the door'), agent('FIRST ANSWER')]);
    await turn('t1', { 'a.txt': '2\n' });
    await addChat('b', [user('BRIEF', { byDram: 'brief' }), agent('SECOND ANSWER')], { from: { chatId: 'a', kind: 'continue' } });
    await turn('t2', { 'b.txt': 'b\n' }, { chatId: 'b' });
    const { text } = await handovers.build('b', 'continue');
    for (const part of ['The user, last request:\n> Mend the door', 'FIRST ANSWER', 'SECOND ANSWER', '- a.txt', '- b.txt']) assert.ok(text.includes(part), part);
    assert.ok(!text.includes('BRIEF'));

    await addChat('c', [user('BRIEF', { byDram: 'brief' }), agent('REVIEW')], { from: { chatId: 'b', kind: 'review' } });
    const after = await handovers.build('c', 'continue');
    assert.ok(after.text.includes('Mend the door') && after.text.includes('REVIEW') && !/FIRST ANSWER|SECOND ANSWER|BRIEF/.test(after.text));
    assert.ok(after.leftOut.includes('What the agent before this one said'));

    await messages.save('a', []);
    index.remove('a');
    const orphan = await handovers.build('b', 'continue');
    assert.ok(orphan.text.includes('> BRIEF'));
    assert.ok(orphan.leftOut.some((each) => each.includes('was deleted')));
});

test('the result of the check goes along', async (t) => {
    const { handovers, addChat, setChecks } = await setUp(t);
    await addChat('a', [user('Mend it')]);
    setChecks([{ chatId: 'a', check: { command: 'npm test', isOn: true }, result: { phase: 'passed', command: 'npm test', output: 'all 3 pass', why: '' } }]);
    assert.ok((await handovers.build('a', 'review')).text.includes('> $ npm test\n> all 3 pass'));
});

test('the "Done when" check goes along when the user says so, and never to a review', async (t) => {
    const { handovers, addChat, index, setChecks, set } = await setUp(t);
    await addChat('a', [user('Mend it')]);
    const check = { command: 'npm test', isOn: true };
    setChecks([{ chatId: 'a', check, result: null }]);
    await handovers.start('a', 'continue', 'two');
    await handovers.start('a', 'review', 'two', { withCheck: true });
    assert.deepEqual(set.done, []);
    const id = await handovers.start('a', 'fresh', 'two', { withCheck: true });
    assert.deepEqual(set.done, [[id, check]]);
    const before = index.list().length;
    set.problem = 'This is not there: test.';
    await assert.rejects(handovers.start('a', 'continue', 'two', { withCheck: true }), /cannot go along\. This is not there: test\. Untick it/);
    assert.equal(index.list().length, before);
    setChecks([{ chatId: 'a', check: { ...check, isOn: false }, result: null }]);
    await handovers.start('a', 'continue', 'two', { withCheck: true });
});

test('a new chat works in the same folder, and its agent gets the text word for word', async (t) => {
    const { handovers, addChat, index, folder, send } = await setUp(t);
    await addChat('a', [user('/clear it'), agent('Mended')], { title: 'Review: Doors' });
    const { text } = await handovers.build('a', 'continue');
    const id = await handovers.start('a', 'continue', 'two');
    const { title, engineId, started, from, folder: where } = index.get(id);
    assert.deepEqual({ title, engineId, started, from, where }, { title: 'Doors', engineId: 'two', started: false, from: { chatId: 'a', kind: 'continue', at: 1 }, where: folder });
    assert.deepEqual(JSON.parse(await send(id, text)), [{ type: 'text', text }]);
});

test('the images of both chats go along, and reach the new agent', async (t) => {
    const { handovers, addChat, images, send } = await setUp(t);
    const url = (text) => `data:image/png;base64,${Buffer.from(text).toString('base64')}`;
    const shown = async (chatId, content, texts) => user(content, { images: texts.length, imageFiles: await Promise.all(texts.map((text) => images.keep(chatId, url(text)))) });
    await addChat('a', [await shown('a', 'Like this', ['one', 'two']), agent('ok')]);
    await addChat('b', [user('BRIEF', { byDram: 'brief' }), agent('ok'), await shown('b', 'And this', ['three'])], { from: { chatId: 'a', kind: 'continue' } });
    const brief = await handovers.build('b', 'continue');
    assert.deepEqual(brief.images, ['one', 'two', 'three'].map(url));
    assert.ok(brief.text.includes('3 of them, the oldest first, are attached'));
    assert.ok(!brief.leftOut.some((each) => each.includes('image')));
    const id = await handovers.start('b', 'continue', 'two', { withImages: true });
    const got = JSON.parse(await send(id, brief.text, 'r', brief.images.map((content) => ({ content }))));
    assert.deepEqual(got.map(({ type }) => type), ['text', 'image', 'image', 'image']);

    await images.forget('a');
    const less = await handovers.build('b', 'continue');
    assert.deepEqual(less.images, [url('three')]);
    assert.ok(less.text.includes('1 of them is attached') && less.leftOut.some((each) => each.startsWith('2 images that you sent.')));
});

test('the newest images go along, as many as fit in one message', async (t) => {
    const { handovers, addChat, images } = await setUp(t);
    const sent = async (chatId, sizes) => {
        const urls = sizes.map((size, i) => `data:image/png;base64,${Buffer.alloc(size, i + 1).toString('base64')}`);
        const names = await Promise.all(urls.map((url) => images.keep(chatId, url)));
        await addChat(chatId, [user('See', { images: urls.length, imageFiles: names })]);
        return urls;
    };
    const many = await sent('many', Array(MAX_IMAGES + 2).fill(10));
    assert.deepEqual((await handovers.build('many', 'continue')).images, many.slice(2));
    const large = await sent('large', [10, MAX_LETTERS, 20]);
    const { images: fits, leftOut } = await handovers.build('large', 'review');
    assert.deepEqual(fits, [large[0], large[2]]);
    assert.ok(leftOut.some((each) => each.startsWith('1 image that you sent.')));
});

test('an agent that says it reads no images gets no chat with images', async (t) => {
    const { handovers, addChat, index, registry } = await setUp(t);
    await addChat('a', [user('Mend it')]);
    registry.registerEngine({ id: 'blind', name: 'Blind', getCapabilities: () => ({ readsImages: false }), initialize: async () => { }, shutdown: async () => { }, isConnected: () => true });
    await assert.rejects(handovers.start('a', 'continue', 'blind', { withImages: true }), /Blind cannot read images\. Untick/);
    assert.equal(index.list().length, 1);
    await handovers.start('a', 'continue', 'blind');
    await handovers.start('a', 'continue', 'own', { withImages: true });
    assert.equal(index.list().length, 3, 'one that does not say gets them');
});

test('a review refuses every edit without a question, and asks about a command', async (t) => {
    const { handovers, addChat, send, asked, read, frames } = await setUp(t);
    await addChat('a', [user('Mend it'), agent('ok')]);
    const id = await handovers.start('a', 'review', 'two');
    assert.deepEqual(JSON.parse(await send(id, 'ask-change {"a.txt":"2"}', 'r1')), { outcome: 'selected', optionId: 'no' });
    assert.deepEqual([asked.length, await read('a.txt')], [0, '1\n']);
    assert.match(frames.find(({ note }) => note).note, /refused an edit\. TWO wants to: Edit a\.txt/);
    assert.match(await send(id, 'permission', 'r2'), /"once"/);
    assert.match(asked[0].message, /Delete files\nThis is a review chat/);

    const other = await handovers.start('a', 'continue', 'two');
    assert.match(await send(other, 'ask-change {"a.txt":"2"}', 'r3'), /"once"/);
    assert.equal(await read('a.txt'), '2');
    assert.doesNotMatch(asked[1].message, /review/);
});

test('only what an agent asks about one action falls under the rules of a review', async () => {
    const asked = [];
    const ask = withReviewRules(async ({ message }) => { asked.push(message); return 'yes'; }, { isReview: () => true, tell() { } });
    for (const effect of [undefined, 'reads', 'unsure', 'edits']) await ask({ effect, message: 'm', sessionKey: 'a' });
    assert.deepEqual(asked.map((each) => each.length > 1), [false, false, true]);
});

test('an agent that DRAM cannot hold back is not used for a review, and a failure leaves no chat behind', async (t) => {
    const { handovers, addChat, index, registry } = await setUp(t);
    await addChat('a', [user('Mend it'), agent('ok')]);
    await assert.rejects(handovers.start('a', 'review', 'own'), /cannot keep Own tools/);
    registry.registerEngine({ id: 'broken', name: 'Broken', initialize: async () => { throw new Error('It is not installed.'); }, shutdown: async () => { } });
    await assert.rejects(handovers.start('a', 'continue', 'broken'), /not installed/);
    await assert.rejects(handovers.build('nobody', 'continue'), /does not have this chat/);
    await addChat('empty', []);
    await assert.rejects(handovers.build('empty', 'continue'), /Nothing was asked/);
    assert.equal(index.list().length, 2);
});

test('a review stays one after a restart, moves to no agent that cannot be held back, and ends when it is cleared', async (t) => {
    const { handovers, addChat, index, messages, registry, root, folder } = await setUp(t);
    await addChat('a', [user('Mend it'), agent('ok')]);
    const id = await handovers.start('a', 'review', 'two');
    assert.equal(new ChatIndex(path.join(root, 'index.json')).get(id).from.kind, 'review');
    const handlers = {};
    registry.executeRequest = async (_request, done) => done(true, {});
    registerChatHandlers({ handle: (name, handler) => { handlers[name] = handler; } }, { sendToRenderer() { } }, () => { }, { index, messages, images: createImageFiles(path.join(folder, 'images')), registry, getDefaultFolder: async () => folder, moving: new Set() }, { clear() { } });
    await assert.rejects(handlers['chats:place']({}, id, { engineId: 'own' }), /cannot review/);
    await handlers['chats:saveMessages']({}, id, [user('x', { byDram: 'brief', images: 2 })]);
    assert.deepEqual(await messages.load(id), [{ role: 'user', content: 'x', byDram: 'brief', images: 2 }]);
    await handlers['chats:saveMessages']({}, id, []);
    assert.equal(index.get(id).from, undefined);
    assert.ok(await fs.stat(folder));
});
