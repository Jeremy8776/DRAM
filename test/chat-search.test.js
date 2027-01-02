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
    const messages = { load: async (id) => { loads.push(id); if (said[id] instanceof Error) throw said[id]; return said[id].map((each) => (typeof each === 'string' ? { role: 'user', content: each } : each)); } };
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

test('what the agent did is found too, and marked as its work', async () => {
    const { said, search } = setup();
    const reply = (...parts) => [{ role: 'assistant', content: 'Done', parts: [...parts, { type: 'text', text: 'Done' }] }];
    const wordsFor = (question, ...parts) => {
        const fresh = setup();
        fresh.said.copy = reply(...parts);
        return fresh.search.find(question);
    };
    const tool = { type: 'tool', id: '1', name: 'shell', title: 'shell', status: 'completed', command: 'npm run varnish', locations: [{ path: 'src/lacquer.ts' }], output: 'primer' };
    assert.deepEqual(await wordsFor('varnish', tool), [{ id: 'copy', words: 'shell · npm run varnish · src/lacquer.ts', isWork: true }]);
    assert.deepEqual(await wordsFor('lacquer shell', tool), [{ id: 'copy', words: 'shell · npm run varnish · src/lacquer.ts', isWork: true }]);
    assert.deepEqual(await wordsFor('primer', tool), [], 'not what a tool gave back');
    assert.deepEqual(await wordsFor('enamel', { type: 'thought', text: 'Use enamel' }), [{ id: 'copy', words: 'Use enamel', isWork: true }]);
    assert.deepEqual(await wordsFor('sand', { type: 'plan', entries: [{ content: 'Sand it', status: 'pending' }] }), [{ id: 'copy', words: 'Sand it', isWork: true }]);
    assert.deepEqual(await wordsFor('beeswax', { type: 'plan', id: 'p', entries: [], text: '# Use beeswax' }), [{ id: 'copy', words: '# Use beeswax', isWork: true }]);
    assert.deepEqual(await wordsFor('stain', { type: 'diff', toolId: '1', path: 'stain.md', oldText: null, newText: 'teak' }), [{ id: 'copy', words: 'stain.md', isWork: true }]);
    assert.deepEqual(await wordsFor('teak', { type: 'diff', toolId: '1', path: 'stain.md', oldText: null, newText: 'teak' }), []);
    assert.deepEqual(await wordsFor('walnut', { type: 'agent', id: 'a', title: 'Helper', state: 'idle', parts: [{ type: 'text', text: 'It is walnut' }] }), [{ id: 'copy', words: 'It is walnut', isWork: true }]);
    assert.deepEqual(await wordsFor('done', tool), [{ id: 'copy', words: 'Done' }], 'the words of a reply are not its work');
    said.copy = reply({ type: 'thought', text: 'The hinge' });
    assert.deepEqual(await search.find('hinge'), [{ id: 'door', words: 'Oil the hinge, then paint it.' }, { id: 'copy', words: 'The hinge', isWork: true }]);
});

test('what was said is shown before what the agent did', async () => {
    const { said, search } = setup();
    said.roof = [{ role: 'assistant', content: '', parts: [{ type: 'thought', text: 'A nail' }] }, 'One nail'];
    assert.deepEqual(await search.find('nail'), [{ id: 'roof', words: 'One nail' }]);
});

test('few chats are read at one time, and two searches read each chat once', async () => {
    let now = 0;
    let most = 0;
    let loads = 0;
    const chats = Array.from({ length: 50 }, (_, i) => ({ id: `c${i}`, title: '', engineId: null, folder: null, updatedAt: 1 }));
    const load = async () => {
        loads += 1;
        most = Math.max(most, ++now);
        await new Promise((resolve) => { setTimeout(resolve, 1); });
        now -= 1;
        return [{ role: 'user', content: 'nail' }];
    };
    const search = new ChatSearch({ index: { list: () => chats, get: (id) => chats.find((chat) => chat.id === id) ?? null }, messages: { load }, nameOf: () => undefined });
    const [one, two] = await Promise.all([search.find('nail'), search.find('nai')]);
    assert.deepEqual(one.map(({ id }) => id), chats.map(({ id }) => id), 'in the order of the list');
    assert.equal(two.length, 50);
    assert.equal(loads, 50);
    assert.ok(most <= 16, `${most} at one time`);
});

test('a chat that could not be read is tried again', async () => {
    const { said, ids } = setup();
    said.roof = new Error('busy');
    assert.deepEqual(await ids('leaks'), []);
    said.roof = ['It leaks'];
    assert.deepEqual(await ids('leaks'), ['roof']);
});
