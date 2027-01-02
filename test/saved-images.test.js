/** The images of saved chats as files, and what a saved message says about them. Real files in a temporary folder. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { ImageRoom } from '../runtime/main/chats/image-room.js';
import { createChatFiles } from '../runtime/main/engine/backends/chat-files.js';
import { createImageFiles } from '../runtime/main/engine/backends/image-files.js';

const PNG = 'data:image/png;base64,QUJD';

async function folder(t) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dram-images-'));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    return root;
}
const filesIn = async (root) => (await fs.readdir(root, { recursive: true, withFileTypes: true })).filter((each) => each.isFile()).map(({ name }) => name);

test('an image comes back as it was, and the same one is kept once in each chat', async (t) => {
    const root = await folder(t);
    const images = createImageFiles(root);
    const [name, again] = await Promise.all([images.keep('one', PNG), images.keep('one', PNG)]);
    assert.equal(name, again);
    assert.match(name, /^[0-9a-f]{32}\.png$/);
    assert.equal(await createImageFiles(root).read('one', name), PNG);
    await assert.rejects(images.read('two', name), /ENOENT/, 'another chat does not have it');
    assert.match(await images.keep('one', 'data:image/jpg;x=1;base64,QUJD'), /\.jpg$/);
    assert.equal((await filesIn(root)).length, 2);
});

test('a chat that is forgotten loses its images, and no other chat does', async (t) => {
    const root = await folder(t);
    const images = createImageFiles(root);
    const late = images.keep('one', PNG);
    await images.forget('one');
    const name = await images.keep('two', PNG);
    await assert.rejects(images.read('one', await late), /ENOENT/);
    assert.equal(await images.read('two', name), PNG);
    await images.forget('never seen');
});

test('the room of all images is counted and freed, and the chats stay', async (t) => {
    const root = await folder(t);
    const room = new ImageRoom(path.join(root, 'chats'));
    assert.equal(await room.size(), 0);
    await room.deleteAll();
    const chats = createChatFiles(path.join(root, 'chats', 'messages'));
    const stores = ['messages', 'server-gone'].map((name) => createImageFiles(path.join(root, 'chats', name, 'images')));
    const [name] = await Promise.all(stores.map((store) => store.keep('one', PNG)));
    await stores[0].keep('two', PNG);
    await chats.save('one', [{ role: 'user', content: 'a', images: 1, imageFiles: [name] }]);
    await fs.writeFile(path.join(root, 'chats', 'index.json'), '{}');
    assert.equal(await room.size(), 9);
    await room.deleteAll();
    assert.equal(await room.size(), 0);
    assert.deepEqual((await filesIn(root)).length, 2);
    assert.equal((await chats.load('one'))[0].content, 'a');
    assert.equal(await stores[0].keep('one', PNG), name, 'a new image is kept as before');
});

test('only images are kept, and only names that DRAM made are read', async (t) => {
    const root = await folder(t);
    const images = createImageFiles(path.join(root, 'images'));
    for (const wrong of ['data:text/html;base64,QUJD', 'data:image/png,ABC', 'data:image/png;base64,', 'https://example.com/a.png', null]) await assert.rejects(images.keep('one', wrong));
    for (const wrong of ['../index.json', `${'a'.repeat(32)}.exe`, `${'a'.repeat(32)}.constructor`, '', null]) await assert.rejects(images.read('one', wrong), /not the name/);
    assert.deepEqual(await filesIn(root), []);
});

test('a saved message keeps the names and the usage, and nothing that is not one', async (t) => {
    const files = createChatFiles(await folder(t));
    const name = `${'0'.repeat(32)}.png`;
    const usage = { inputTokens: 5, outputTokens: null, cost: 0 };
    await files.save('one', [
        { role: 'user', content: 'a', images: 2, imageFiles: [name, '../x.png', 7] },
        { role: 'assistant', content: 'b', usage: { ...usage, more: 1 } },
        { role: 'assistant', content: 'c', usage: { inputTokens: '5', outputTokens: 1, cost: 1 }, imageFiles: 'x' },
        { role: 'assistant', content: 'd', usage: { inputTokens: 1 } }
    ]);
    assert.deepEqual(await files.load('one'), [
        { role: 'user', content: 'a', images: 2, imageFiles: [name] }, { role: 'assistant', content: 'b', usage }, { role: 'assistant', content: 'c' }, { role: 'assistant', content: 'd' }
    ]);
});
