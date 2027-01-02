/** The user's memory for every agent: what an agent is told, how it proposes a line, and that only the user lets one in. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { createBrief } from '../runtime/main/brain/chat-brief.js';
import { Memory } from '../runtime/main/brain/memory.js';
import { registerBrainHandlers } from '../runtime/main/ipc/brain.js';
import { memoryLines } from '../runtime/renderer/components/settings/brain-memory.js';
import { processTtsStreaming, takeSentences } from '../runtime/renderer/modules/tts-handler.js';
import { splitMemory } from '../runtime/shared/memory-line.js';
import { setup, textOf } from './helpers/acp-chat.mjs';

async function place(t, text) {
    const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'dram-memory-'));
    t.after(() => fs.rm(folder, { recursive: true, force: true }));
    const saved = {};
    const memory = new Memory(path.join(folder, '.dram', 'MEMORY.md'), { get: (key) => saved[key], set: async (key, value) => { saved[key] = value; } });
    if (text !== undefined) {
        await memory.makeFile();
        await fs.writeFile(memory.file, text);
    }
    return { memory, raw: () => fs.readFile(memory.file, 'utf8') };
}

const nothing = { tell: async () => ({ text: '', remark: null }) };
const briefOf = (memory) => createBrief({ rules: { read: async () => ({ text: '', mistake: null }) }, skills: nothing, memory });

test('a line is added at the end, once, and what the user wrote stays as it is', async (t) => {
    const { memory, raw } = await place(t, 'I like tea');
    await memory.add('  I work in London. ');
    await memory.add('- I work in London.');
    await memory.add('I like tea');
    assert.equal(await raw(), 'I like tea\n- I work in London.\n');
    assert.deepEqual(await memory.has(['I work in London.', 'I work in Leeds.']), [true, false]);
});

test('the first line makes the file, with a note that no agent gets', async (t) => {
    const { memory, raw } = await place(t);
    await memory.add('I like tea');
    assert.match(await raw(), /^<!--[\s\S]*-->\n- I like tea\n$/);
    assert.deepEqual(await memory.read(), { text: '- I like tea', mistake: null });
});

test('lines that come at the same time all get in, with the line ends of the file', async (t) => {
    const { memory, raw } = await place(t, 'one\r\n');
    await Promise.all(['two', 'three'].map((line) => memory.add(line)));
    assert.equal(await raw(), 'one\r\n- two\r\n- three\r\n');
});

test('what is no line of plain text, or has no room, is refused, and the file stays as it was', async (t) => {
    const full = 'x'.repeat(16 * 1024 - 5);
    const { memory, raw } = await place(t, full);
    for (const wrong of ['', ' - ', 'a\nb', 'a\u202eb', 'x'.repeat(501), 5, null]) await assert.rejects(memory.add(wrong), undefined, String(wrong));
    await assert.rejects(memory.add('too much'), /Your memory is full/);
    assert.equal(await raw(), full);

    await fs.writeFile(memory.file, Buffer.from([0xff, 0xfe, 0x41]));
    await assert.rejects(memory.add('new'), /did not add the line\. Your memory is left out\. It is not plain text/);
    assert.equal((await fs.readFile(memory.file)).length, 3);
});

test('an agent gets the memory and how to propose a line, unless the user turned that off', async (t) => {
    const { memory } = await place(t, '- I like tea\n');
    const first = setup(t, { brief: briefOf(memory) });
    const told = JSON.parse(textOf(await first.chat('told')));
    assert.match(told.prompt[1], /- I like tea[\s\S]*starts with \[memory\]/);

    await memory.letSuggest(false);
    assert.match((await memory.tell()).text, /- I like tea$/);
    await fs.writeFile(memory.file, '');
    const second = setup(t, { brief: briefOf(memory) });
    assert.deepEqual(JSON.parse(textOf(await second.chat('told'))).prompt, ['told'], 'with nothing to tell, nothing goes along');
});

test('a memory that cannot be used is left out, and the chat says why', async (t) => {
    const { memory } = await place(t, 'x'.repeat(17 * 1024));
    const { text, remarks } = await briefOf(memory)({ readsFiles: false });
    assert.doesNotMatch(text, /xxx/);
    assert.match(remarks[0], /^Your memory is left out\. The file is too big\. It can have 16 KB/);
});

test('proposals are taken out of a reply, and only they', () => {
    assert.deepEqual(splitMemory('Done.\n\n[memory] You like tea.\r\n- [Memory] You live in Leeds.\n[memory] You like tea.'), { text: 'Done.', lines: ['You like tea.', 'You live in Leeds.'] });
    for (const reply of [
        'Done.', 'Write [memory] in front of it.', '```\n[memory] an example\n```', '[memory]', `[memory] ${'x'.repeat(501)}`, '[memory] You like\u202e tea.'
    ]) assert.deepEqual(splitMemory(reply), { text: reply, lines: [] }, reply);
});

test('a proposal is not read aloud', async () => {
    assert.deepEqual(takeSentences('Done.\n[memory] You like tea. And cake.\nBye. '), { sentences: ['Done.', 'Bye.'], rest: '' });
    const said = [];
    for (const piece of ['Done.\n[mem', 'ory] You like ', 'tea. And', ' cake.']) await processTtsStreaming(piece, false, 'r', (text) => said.push(text));
    await processTtsStreaming(null, true, 'r', (text) => said.push(text));
    assert.deepEqual(said, ['Done.']);
});

test('the interface can add a line and ask for known ones, and a wrong list is refused', async (t) => {
    const { memory } = await place(t);
    const handlers = {};
    registerBrainHandlers({ handle: (name, run) => { handlers[name] = (...args) => run({}, ...args); } }, { rules: {}, skills: {}, memory, without: () => ['X'], open: async () => '' });
    await handlers['brain:remember']('I like tea');
    assert.deepEqual(await handlers['brain:remembers'](['I like tea', 'No']), [true, false]);
    await assert.rejects(async () => handlers['brain:remembers']('I like tea'));
    await assert.rejects(async () => handlers['brain:remembers']([{}]));
    await handlers['brain:letSuggest'](false);
    const { size, canSuggest, others } = await handlers['brain:memory']();
    assert.deepEqual({ size, canSuggest, others }, { size: 12, canSuggest: false, others: ['X'] });
});

test('Settings says who gets the memory, and why nobody does', () => {
    assert.deepEqual(memoryLines({ size: 0, mistake: 'Your memory is left out.', others: ['X'] }), ['Your memory is left out.']);
    assert.deepEqual(memoryLines({ size: 0, mistake: null, others: [] }), ['Your memory is empty.']);
    assert.match(memoryLines({ size: 12, mistake: null, others: ['X'] }).join(' '), /12 characters.*Not from DRAM: X\./);
});
