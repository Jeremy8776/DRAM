/** Finding a saved chat: by what was said in it, and by what the list shows about it. */
import assert from 'node:assert/strict';
import test from 'node:test';

import { ChatSearch } from '../runtime/main/chats/chat-search.js';

function setup() {
    const chats = [
        { id: 'door', title: 'Fix the door', engineId: 'a', folder: 'C:\\Work\\House', updatedAt: 1 },
        { id: 'roof', title: 'New chat', engineId: 'gone', folder: null, updatedAt: 1 },
        { id: 'copy', title: 'Paint', engineId: null, folder: 'C:\\copies\\x1', worktree: { id: 'w', folder: 'D:\\Garden' }, updatedAt: 1 }
    ];
    const said = { door: ['It squeaks', 'Oil the\n  hinge, then paint it.'], roof: ['The ROOF leaks', ''], copy: [] };
    const loads = [];
    const messages = { load: async (id) => { loads.push(id); if (said[id] instanceof Error) throw said[id]; return said[id].map((content) => ({ role: 'user', content })); } };
    const search = new ChatSearch({ index: { list: () => [...chats], get: (id) => chats.find((chat) => chat.id === id) ?? null }, messages, nameOf: (id) => (id === 'a' ? 'Agent A' : undefined) });
    return { chats, said, loads, search, ids: async (question) => (await search.find(question)).map(({ id }) => id) };
}

test('every word must be there, in any order, place and case', async () => {
    const { ids } = setup();
    assert.deepEqual(await ids('roof'), ['roof']);
    assert.deepEqual(await ids('PAINT'), ['door', 'copy']);
    assert.deepEqual(await ids('hinge house agent'), ['door']);
    assert.deepEqual(await ids('hinge roof'), []);
    assert.deepEqual(await ids('garden'), ['copy'], 'the project, not the separate copy');
    assert.deepEqual(await ids('copies'), []);
    assert.deepEqual(await ids('  '), []);
    assert.deepEqual(await ids('.*'), [], 'words, not a pattern');
});

test('the words around the place are shown, and nothing when only the title fits', async () => {
    const { search } = setup();
    assert.deepEqual(await search.find('hinge'), [{ id: 'door', words: 'Oil the hinge, then paint it.' }]);
    assert.deepEqual(await search.find('fix'), [{ id: 'door', words: null }]);
    const long = setup();
    long.said.roof = [`${'a '.repeat(50)}nail${' b'.repeat(100)}`];
    const [{ words }] = await long.search.find('nail');
    assert.match(words, /^…(a )+nail( b)+…$/);
    assert.ok(words.length < 160);
});

test('the place where all words are together comes first', async () => {
    const { said, search } = setup();
    said.roof = ['one', 'two', 'two and one'];
    assert.deepEqual(await search.find('one two'), [{ id: 'roof', words: 'two and one' }]);
});

test('a chat is read again only after it changed, and a deleted one is not found', async () => {
    const { chats, said, loads, ids } = setup();
    await ids('leaks');
    await ids('leaks');
    assert.equal(loads.length, 3);
    said.roof = ['It is dry'];
    chats[1] = { ...chats[1], updatedAt: 2 };
    assert.deepEqual(await ids('dry'), ['roof']);
    assert.equal(loads.length, 4);
    chats.splice(1, 1);
    assert.deepEqual(await ids('dry'), []);
});

test('a chat that cannot be read is still found by its title', async () => {
    const { said, ids } = setup();
    said.door = new Error('damaged');
    assert.deepEqual(await ids('door'), ['door']);
    assert.deepEqual(await ids('roof'), ['roof']);
});
