/** Commands that the user writes: the file, the folder, and what happens when one runs. */
import { Node } from './helpers/fake-page.mjs';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

const { EXAMPLE, readCommand } = await import('../runtime/main/own-commands/command-format.js');
const { OwnCommands } = await import('../runtime/main/own-commands/own-commands.js');
const { registerOwnCommandHandlers } = await import('../runtime/main/ipc/own-commands.js');
const { allActions, findActions, isReady, registerActions } = await import('../runtime/renderer/modules/actions.js');
const { elements } = await import('../runtime/renderer/modules/elements.js');
const { initOwnCommands, missingIn, runOwnCommand, takeCommands } = await import('../runtime/renderer/modules/own-commands.js');
const { commandLines } = await import('../runtime/renderer/components/settings/own-commands.js');
const { readShortcuts } = await import('../runtime/shared/shortcuts.js');

test('a file is a text, with lines about it when the user wants them', () => {
    assert.deepEqual(readCommand('explain-this', 'Explain this.\n'), { title: 'Explain this', words: '', run: [], text: 'Explain this.' });
    assert.deepEqual(readCommand('a', '\uFEFF---\r\ntitle: "Say: why"\r\nrun: new-chat, show-changes\r\nwords: because\r\n---\r\n\r\nWhy?\r\n\r\n---\r\nEnd\r\n'), {
        title: 'Say: why', words: 'because', run: ['new-chat', 'show-changes'], text: 'Why?\n\n---\nEnd'
    });
    assert.equal(readCommand('a', '---\nrun: new-chat\n---\n').text, null, 'a command can have no text');
    assert.deepEqual(readCommand('a', EXAMPLE).run, ['new-chat']);
});

test('a mistake in a file is named', () => {
    for (const [file, why] of [
        ['', /does nothing yet/], ['---\ntitle: A\n---\n', /does nothing yet/], ['---\ntitle: A\ntext', /must end with a line/],
        ['---\nsend: yes\n---\nx', /does not know "send". It knows title, words, run/], ['---\nhello\n---\nx', /"hello" must be a name and a value/],
        ['---\ntitle: A\ntitle: B\n---\nx', /"title" is there twice/], ['---\ntitle:\n---\nx', /"title" must be text/],
        ['---\nrun: New Chat\n---\n', /"New Chat" in "run"/], ['---\nrun: settings:tab-x\n---\n', /not the name of a command/],
        ['---\nrun: command-b\n---\n', /cannot run another one/], [`---\nrun: ${Array(11).fill('new-chat').join(',')}\n---\n`, /10 commands at most/]
    ]) assert.throws(() => readCommand('a', file), why, file);
});

function setUp(files, readsFolder = true) {
    const root = mkdtempSync(path.join(tmpdir(), 'dram-commands-'));
    const folder = path.join(root, 'commands');
    const write = (name, text) => writeFileSync(path.join(folder, name), text);
    if (files) mkdirSync(folder);
    for (const [name, text] of Object.entries(files ?? {})) write(name, text);
    const news = [];
    return { folder, news, write, commands: new OwnCommands({ folder, readsFolder, onChange: (overview) => news.push(overview) }), end: () => rmSync(root, { recursive: true, force: true }) };
}

test('each file is a command, and a mistake keeps the last good one', async () => {
    const at = setUp({ 'b.md': 'B', 'a.md': 'A', 'Read Me.md': 'x', 'note.txt': 'x', '.hidden.md': 'x' });
    await at.commands.start();
    assert.deepEqual(at.commands.overview().commands.map(({ id, command }) => [id, command?.text]), [['Read Me', undefined], ['a', 'A'], ['b', 'B']]);
    assert.match(at.commands.overview().commands[0].mistake, /only small letters/);
    at.write('a.md', '---\nsend: yes\n---\n');
    await at.commands.reload();
    await at.commands.reload();
    assert.equal(at.news.length, 1, 'told once');
    const [, a] = at.news[0].commands;
    assert.deepEqual([a.command.text, /does not know "send"/.test(a.mistake)], ['A', true]);
    at.write('b.md', 'x'.repeat(70_000));
    await at.commands.reload();
    assert.match(at.news[1].commands[2].mistake, /too big/);
    at.end();
});

test('a new command gets a new name, and one that goes is put away, not deleted', async () => {
    const at = setUp();
    await at.commands.start();
    assert.deepEqual([at.commands.overview().commands, existsSync(at.folder)], [[], false]);
    const files = [await at.commands.make(), await at.commands.make()];
    assert.deepEqual(files.map((file) => path.basename(file)), ['my-command.md', 'my-command-2.md']);
    assert.equal(readFileSync(files[0], 'utf8'), EXAMPLE);
    const away = [];
    await at.commands.remove('my-command', async (file) => { away.push(file); rmSync(file); });
    assert.deepEqual([away, at.news.at(-1).commands.map(({ id }) => id)], [[files[0]], ['my-command-2']]);
    await assert.rejects(at.commands.remove('../shortcuts', async () => assert.fail()), /not there any more/);
    at.end();
});

test('safe mode reads and writes nothing', async () => {
    const at = setUp({ 'a.md': 'A' }, false);
    await at.commands.start();
    await at.commands.reload();
    assert.deepEqual(at.commands.overview().commands, []);
    await assert.rejects(at.commands.make(), /safe mode/);
    at.end();
});

test('the page names a command, never a file', async () => {
    const at = setUp({ 'a.md': 'A' });
    await at.commands.start();
    const handlers = {};
    const opened = [];
    registerOwnCommandHandlers({ handle: (name, run) => { handlers[name] = run; } }, { commands: at.commands, open: async (file) => { opened.push(file); return ''; }, putAway: async () => undefined, onFolder() { } });
    for (const id of ['../mcp', 'b', '']) await assert.rejects(async () => handlers['ownCommands:openFile']({}, id));
    await handlers['ownCommands:openFile']({}, 'a');
    assert.deepEqual(opened, [path.join(at.folder, 'a.md')]);
    at.end();
});

test('a command joins the one list, runs its steps in order, writes, and never sends', async (t) => {
    // Messages on screen go after a while, and this does not wait for that.
    t.mock.timers.enable({ apis: ['setTimeout'] });
    document.head = new Node();
    const toasts = new Node();
    document.getElementById = (id) => (id === 'dram-toast-stack' ? toasts : null);
    const done = [];
    let isOpen = true;
    registerActions('test', () => [
        { id: 'one', title: 'One', group: '', run: async () => { await null; done.push('one'); } },
        { id: 'two', title: 'Two', group: '', isReady: () => isOpen, run: () => done.push('two') }
    ]);
    elements.messageInput = { value: 'Mine', dispatchEvent: ({ type }) => done.push(type), focus: () => done.push('focus') };
    const command = { title: 'Ask why', words: 'reason', run: ['one', 'two'], text: 'Why?' };
    const other = { title: 'Broken', words: '', run: ['gone'], text: null };
    const entry = (id, its) => ({ id, command: its, mistake: null });
    const overview = { folder: '', readsFolder: true, commands: [entry('why', command), entry('broken', other), { id: 'never-good', command: null, mistake: 'No.' }] };
    document.dispatchEvent = () => undefined;
    window.dram = { ownCommands: { onChanged() { }, list: async () => overview } };
    await initOwnCommands();
    assert.match(toasts.children[0].innerHTML, /never-good\.md has a mistake/);

    const own = allActions().filter(({ group }) => group === 'Yours');
    assert.deepEqual(own.map((action) => [action.id, isReady(action)]), [['command-why', true], ['command-broken', false]]);
    assert.deepEqual(readShortcuts({ 'command-why': 'ctrl+j' }), { 'command-why': 'Ctrl+J' }, 'its name can have keys');
    assert.equal(findActions('reason', allActions())[0].id, 'command-why');
    await own[0].run();
    assert.deepEqual([done, elements.messageInput.value], [['one', 'two', 'input', 'focus'], 'Mine\n\nWhy?']);

    isOpen = false;
    done.length = 0;
    await assert.rejects(runOwnCommand(command), /“Ask why” stopped, because “Two” cannot be used now/);
    assert.deepEqual([done, elements.messageInput.value], [['one'], 'Mine\n\nWhy?'], 'nothing is written after a step that failed');
    assert.deepEqual(missingIn(other), ['gone']);
    takeCommands({ ...overview, commands: [] });
    assert.ok(!allActions().some(({ id }) => id.startsWith('command-')));
});

test('Settings says what a command does, and why it cannot be used', () => {
    assert.deepEqual(commandLines({ id: 'a', command: { title: 'A', words: '', run: ['new-chat'], text: 'One\n\ntwo' }, mistake: null }, []), ['Runs new-chat', 'Writes: One two']);
    assert.match(commandLines({ id: 'a', command: { title: 'A', words: '', run: ['x'], text: null }, mistake: null }, ['x'])[1], /does not have: x/);
    assert.deepEqual(commandLines({ id: 'a', command: null, mistake: 'No.' }, []), ['Cannot be used. No.']);
});
