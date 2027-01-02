/** What the user changes in DRAM: shortcuts, layout, the files they are in, and the list of commands. */
import './helpers/fake-page.mjs';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

register('./helpers/app-paths.mjs', import.meta.url);

const { keysOf, readKeys, readShortcuts, showKeys } = await import('../runtime/shared/shortcuts.js');
const { LAYOUT_PARTS, NORMAL_LAYOUT, layoutChange, readLayout } = await import('../runtime/shared/layout.js');
const { UserFile } = await import('../runtime/main/yours/user-file.js');
const { registerYoursHandlers } = await import('../runtime/main/ipc/yours.js');
const { allActions, canHaveKeys, findActions, registerActions } = await import('../runtime/renderer/modules/actions.js');
const { assignKeys, captureKeys, initShortcuts } = await import('../runtime/renderer/modules/shortcuts.js');
const { state } = await import('../runtime/renderer/modules/state.js');
const { nextZoom, registerOwnActions } = await import('../runtime/renderer/modules/own-actions.js');
const { changeFor, unknownNames } = await import('../runtime/renderer/components/settings/shortcuts.js');

const press = (key, held = '', code = '') => ({ key, code, ctrlKey: held.includes('c'), altKey: held.includes('a'), shiftKey: held.includes('s'), metaKey: held.includes('m') });

test('keys are written in one way, and keys for typing are refused', () => {
    assert.deepEqual(['shift+CTRL+f', 'cmd + k', 'F5', 'Alt+arrowup', 'Ctrl+,'].map(readKeys), ['Ctrl+Shift+F', 'Ctrl+K', 'F5', 'Alt+ArrowUp', 'Ctrl+,']);
    for (const wrong of ['', 'Ctrl', 'Ctrl+', 'Ctrl+Ctrl+A', 'Hyper+K', 'Ctrl+AB']) assert.throws(() => readKeys(wrong), /not a set of keys/, wrong);
    assert.throws(() => readKeys('Shift+A'), /needs Ctrl or Alt/);
    assert.throws(() => readKeys('Ctrl+C'), /text that you write/);
});

test('a key press gives the same words as the file, on each keyboard and system', () => {
    assert.equal(keysOf(press('F', 'cs', 'KeyF'), false), 'Ctrl+Shift+F');
    assert.equal(keysOf(press('л', 'c', 'KeyK'), false), 'Ctrl+K', 'other letters');
    assert.equal(keysOf(press('a', 'c', 'KeyQ'), false), 'Ctrl+A', 'letters in other places');
    assert.equal(keysOf(press('&', 'c', 'Digit1'), false), 'Ctrl+1', 'digits that need Shift');
    assert.equal(keysOf(press('+', 'c', 'BracketRight'), false), 'Ctrl+=');
    assert.equal(keysOf(press('k', 'm', 'KeyK'), true), 'Ctrl+K');
    assert.deepEqual([keysOf(press('k', 'm', 'KeyK'), false), keysOf(press('k', 'c', 'KeyK'), true), keysOf(press('Control', 'c', 'ControlLeft'), false)], [null, null, null]);
    assert.equal(keysOf({ ...press('}', 'ca', 'Digit0'), getModifierState: (name) => name === 'AltGraph' }, false), null, 'AltGr types a character');
    assert.deepEqual([showKeys('Ctrl+Alt+0', true), showKeys('Ctrl+Alt+0', false)], ['Cmd+Option+0', 'Ctrl+Alt+0']);
});

test('the file of shortcuts has names and keys, each once', () => {
    assert.deepEqual(readShortcuts({ 'new-chat': 'ctrl+t', compare: null }), { 'new-chat': 'Ctrl+T', compare: null });
    assert.throws(() => readShortcuts({ a: 'Ctrl+T', b: 'ctrl+t' }), /"Ctrl\+T" is there twice, for "a" and "b"/);
    assert.throws(() => readShortcuts({ a: 5 }), /keys of "a" must be text/);
    for (const wrong of [[], null, 'x']) assert.throws(() => readShortcuts(wrong), /must be a list/);
    assert.throws(() => readShortcuts(JSON.parse('{"__proto__": "Ctrl+T"}')), /not the name of a command/);
});

test('the file of the layout has known names in safe limits', () => {
    assert.deepEqual(readLayout({}), NORMAL_LAYOUT);
    assert.deepEqual(readLayout({ zoom: 1.5, hide: ['usage', 'usage'] }), { ...NORMAL_LAYOUT, zoom: 1.5, hide: ['usage'] });
    for (const [wrong, why] of [[{ zoom: 9 }, /"zoom" must be a number from 0\.7 to 2/], [{ zoom: '1' }, /"zoom"/], [{ chatWidth: NaN }, /"chatWidth"/], [{ hide: ['settings'] }, /"hide" must be/], [{ side: 'left' }, /does not know "side"/], [{ chatList: 1 }, /"chatList" must be true or false/], [{ chatListWidth: 20 }, /"chatListWidth"/], [{ panelWidth: '40%' }, /"panelWidth"/]]) {
        assert.throws(() => readLayout(wrong), why);
    }
    assert.deepEqual([layoutChange('zoom', 1), layoutChange('hide', []), layoutChange('zoom', 1.2)], [[{}, ['zoom']], [{}, ['hide']], [{ zoom: 1.2 }, []]]);
    const page = readFileSync('src/renderer/index.html', 'utf8') + readFileSync('src/renderer/components/sidebar.ts', 'utf8');
    for (const { selector } of LAYOUT_PARTS) assert.ok(page.includes(`id="${selector.slice(1)}"`), selector);
});

test('one step of the size is ten percent, and stops at the ends', () => {
    assert.deepEqual([nextZoom(1, 1), nextZoom(1.1, 1), nextZoom(0.7, -1), nextZoom(2, 1), nextZoom(1.25, -1)], [1.1, 1.2, 0.7, 2, 1.2]);
});

function setUp(text, { saved = {}, readsFile = true } = {}) {
    const root = mkdtempSync(path.join(tmpdir(), 'dram-yours-'));
    const file = path.join(root, 'shortcuts.json');
    if (text !== undefined) writeFileSync(file, text);
    const news = [];
    const settings = { get: (key) => saved[key], set: async (key, value) => { saved[key] = value; return true; } };
    return { file, news, saved, user: new UserFile({ file, readsFile, read: readShortcuts, key: 'k', settings, onChange: (state) => news.push(state) }), end: () => rmSync(root, { recursive: true, force: true }) };
}

test('there is no file until something changes, and a change keeps the rest of it', async () => {
    const at = setUp();
    await at.user.start();
    assert.deepEqual([at.user.state().value, existsSync(at.file)], [{}, false]);
    await at.user.save({ a: 'Ctrl+T' });
    writeFileSync(at.file, '{\n    "b": "ctrl+u",\n    "a": "Ctrl+T"\n}\n');
    await at.user.save({ c: null }, ['a']);
    assert.equal(readFileSync(at.file, 'utf8'), '{\n    "b": "ctrl+u",\n    "c": null\n}\n', 'the user’s own way of writing stays');
    assert.deepEqual(at.news.at(-1).value, { b: 'Ctrl+U', c: null });
    await assert.rejects(at.user.save({ d: 'Ctrl+U' }), /there twice/);
    assert.ok(!readFileSync(at.file, 'utf8').includes('"d"'));
    at.end();
});

test('a mistake keeps the last good values, also after a restart, and is never written over', async () => {
    const at = setUp('{ "a": "Ctrl+T" }');
    await at.user.start();
    writeFileSync(at.file, '{ "a": ');
    await at.user.reload();
    await at.user.reload();
    assert.deepEqual([at.news.length, at.user.state().value], [1, { a: 'Ctrl+T' }]);
    assert.match(at.user.state().mistake, /not correct JSON/);
    await assert.rejects(at.user.save({ b: null }), /has a mistake/);
    assert.equal(readFileSync(at.file, 'utf8'), '{ "a": ');

    const again = new UserFile({ file: at.file, readsFile: true, read: readShortcuts, key: 'k', settings: { get: (key) => at.saved[key], set: async () => true }, onChange() { } });
    await again.start();
    assert.deepEqual(again.state().value, { a: 'Ctrl+T' });
    writeFileSync(at.file, '{}');
    await again.reload();
    assert.deepEqual([again.state().value, again.state().mistake], [{}, null]);
    at.end();
});

test('a reset puts the file aside, also one with a mistake', async () => {
    const at = setUp('{ "a": ');
    await at.user.start();
    const old = await at.user.reset();
    assert.equal(readFileSync(old, 'utf8'), '{ "a": ');
    assert.deepEqual([existsSync(at.file), at.user.state().value, at.user.state().mistake, await at.user.reset()], [false, {}, null, null]);
    at.end();
});

test('safe mode neither reads nor writes the file', async () => {
    const at = setUp('{ "a": "Ctrl+T" }', { readsFile: false });
    await at.user.start();
    await at.user.reload();
    assert.deepEqual(at.user.state().value, {});
    await assert.rejects(at.user.save({ b: null }), /safe mode/);
    await assert.rejects(at.user.reset(), /safe mode/);
    assert.ok(existsSync(at.file));
    at.end();
});

test('the page can only name the files that there are', async () => {
    const handlers = {};
    const calls = [];
    const file = { save: async (...args) => calls.push(args) };
    registerYoursHandlers({ handle: (name, run) => { handlers[name] = run; } }, { files: { shortcuts: file, layout: file }, open: async () => '', onFile() { }, restart: (isSafe) => calls.push(isSafe) });
    for (const name of ['../mcp', 'constructor', 5]) await assert.rejects(handlers['yours:save']({}, name, {}), /Invalid input/);
    await assert.rejects(handlers['yours:save']({}, 'layout', []), /Invalid input/);
    await handlers['yours:save']({}, 'layout', { zoom: 1 }, ['hide']);
    await handlers['yours:restart']({}, 'yes');
    assert.deepEqual(calls, [[{ zoom: 1 }, ['hide']], false]);
});

test('the keys of the user win, and the command that had them has none', () => {
    const actions = [{ id: 'a', keys: 'Ctrl+A1' }, { id: 'b', keys: 'Ctrl+B' }, { id: 'c' }, { id: 'chat:1', keys: 'Ctrl+9' }];
    assert.deepEqual([...assignKeys(actions, {})], [['a', 'Ctrl+A1'], ['b', 'Ctrl+B'], ['c', null]]);
    assert.deepEqual([...assignKeys(actions, { c: 'Ctrl+B', a: null })], [['a', null], ['b', null], ['c', 'Ctrl+B']]);
    assert.deepEqual(changeFor('a', 'Ctrl+B', { c: 'Ctrl+B', d: null }), { c: null, a: 'Ctrl+B' });
    assert.deepEqual(changeFor('a', null, { c: null }), { a: null });
    assert.deepEqual(unknownNames({ a: null, old: 'Ctrl+T' }, actions), ['old']);
});

test('a part brings its commands, and takes them along when it goes', () => {
    const takeOut = registerActions('part', () => [{ id: 'x', title: 'Open the door', group: 'House', run() { } }, { id: 'y', title: 'Door bell', group: 'House', words: 'ring', run() { } }]);
    registerActions('other', () => [{ id: 'x', title: 'Another x', group: 'House', run() { } }]);
    assert.deepEqual(allActions().map(({ title }) => title), ['Open the door', 'Door bell'], 'one command for each name');
    assert.deepEqual(findActions('door', allActions()).map(({ id }) => id), ['y', 'x'], 'a title that starts with it is first');
    assert.deepEqual(findActions('ring house', allActions()).map(({ id }) => id), ['y']);
    assert.deepEqual(findActions('window', allActions()), []);
    takeOut();
    assert.deepEqual(allActions().map(({ title }) => title), ['Another x']);
    registerActions('other', () => []);
});

test('DRAM’s own commands have names and keys that the user’s file could hold, each once', () => {
    Object.assign(document, { querySelectorAll: () => [] });
    window.dram = { platform: 'win32', themes: {}, yours: {} };
    Object.assign(state, { currentSessionId: 'a', sessions: [{ id: 'a', name: 'Here' }, { id: 'b', name: 'The doors' }] });
    registerOwnActions();
    assert.deepEqual(allActions().filter(({ group }) => group === 'Open chats').map(({ title }) => title), ['The doors'], 'a chat has its own name');
    const own = allActions().filter(canHaveKeys);
    assert.ok(own.length > 20);
    const keys = Object.fromEntries(own.map(({ id, keys: its = null }) => [id, its]));
    assert.deepEqual(readShortcuts(keys), keys);
});

test('a press runs its command once, waits behind a dialog, and leaves other keys alone', async () => {
    let listener;
    let cover = null;
    Object.assign(document, { addEventListener: (name, run) => { if (name === 'keydown') listener = run; }, querySelector: () => cover });
    const runs = [];
    for (const owner of ['palette', 'chats', 'places', 'look']) registerActions(owner, () => []);
    registerActions('test', () => [
        { id: 'one', title: '1', group: '', keys: 'Ctrl+J', run: () => runs.push('one') },
        { id: 'not-now', title: '2', group: '', keys: 'Ctrl+M', isReady: () => false, run: () => runs.push('not-now') },
        { id: 'way-back', title: '3', group: '', keys: 'Ctrl+Alt+0', isAlways: true, run: () => runs.push('way-back') }
    ]);
    initShortcuts(() => ({}));
    const send = async (event) => {
        let isUsed = false;
        listener({ ...event, preventDefault: () => { isUsed = true; }, stopPropagation() { } });
        await new Promise((resolve) => setImmediate(resolve));
        return isUsed;
    };
    assert.equal(await send(press('j', 'c', 'KeyJ')), true);
    await send({ ...press('j', 'c', 'KeyJ'), repeat: true });
    assert.deepEqual([await send(press('j', '', 'KeyJ')), await send(press('q', 'c', 'KeyQ')), await send({ ...press('j', 'c', 'KeyJ'), isComposing: true })], [false, false, false]);
    assert.equal(await send(press('m', 'c', 'KeyM')), true);
    cover = {};
    await send(press('j', 'c', 'KeyJ'));
    await send(press('0', 'ca', 'Digit0'));
    assert.deepEqual(runs, ['one', 'way-back']);

    const told = [];
    captureKeys((keys, problem) => told.push([keys, Boolean(problem)]));
    await send(press('Control', 'c', 'ControlLeft'));
    await send(press('c', 'c', 'KeyC'));
    await send(press('j', 'c', 'KeyJ'));
    assert.deepEqual([told, runs.length], [[[null, true], ['Ctrl+J', false]], 2], 'a key that is captured runs nothing');
});
