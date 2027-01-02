/** Panels of the user: what a folder must hold, whose yes counts for what, and what each power does. */
import './helpers/fake-page.mjs';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { register } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

register('./helpers/app-paths.mjs', import.meta.url);

const { describePowers, readPanel, remarkOn } = await import('../runtime/main/panels/panel-format.js');
const { isPlainName } = await import('../runtime/main/user-text.js');
const { Panels } = await import('../runtime/main/panels/panels.js');
const { PanelPowers } = await import('../runtime/main/panels/panel-powers.js');
const { FolderWatch } = await import('../runtime/main/themes/watch-folder.js');
const { registerPanelHandlers } = await import('../runtime/main/ipc/panels.js');
const { allActions } = await import('../runtime/renderer/modules/actions.js');
const { closeOtherPanels, registerSidePanels } = await import('../runtime/renderer/modules/side-panels.js');
const { modeFor, questionFor, statusOf } = await import('../runtime/renderer/components/panel-place.js');
const { panelLines } = await import('../runtime/renderer/components/settings/panels.js');

test('a panel says its name and its powers, and DRAM knows each one', () => {
    assert.deepEqual(readPanel({ name: ' Notes ' }), { name: 'Notes', about: null, powers: [] });
    assert.deepEqual(readPanel({ name: 'N', about: 'x', powers: ['save', 'save', 'network:API.Example.com'] }).powers, ['save', 'network:api.example.com']);
    for (const [wrong, why] of [
        [[], /must be a list of names/], [{}, /"name" must be text/], [{ name: 'a\nb' }, /one line/], [{ name: 'a\u202eb' }, /one line/], [{ name: 'x'.repeat(61) }, /60/],
        [{ name: 'N', power: [] }, /does not know "power"/], [{ name: 'N', powers: 'save' }, /must be a list/], [{ name: 'N', powers: [5] }, /must be text/]
    ]) assert.throws(() => readPanel(wrong), why);
    for (const power of ['keys', 'files', 'network', 'constructor']) assert.throws(() => readPanel({ name: 'N', powers: [power] }), /does not know the power/, power);
    for (const host of ['', '*', '*.example.com', 'localhost', '127.0.0.1', '[::1]', 'example.com:8080', 'example.com/x', 'a@example.com', 'https://example.com', 'example.com.', '0x7f.1', 'exämple.com']) {
        assert.throws(() => readPanel({ name: 'N', powers: [`network:${host}`] }), /full name of one server/, host);
    }
});

test('the question is in words, and says what powers can do together', () => {
    assert.match(describePowers(['network:api.example.com'])[0].text, /Send data to api\.example\.com/);
    assert.equal(remarkOn(['read-chat', 'save']), null);
    assert.match(remarkOn(['read-chat', 'network:a.example.com', 'network:b.example.com']), /send your chats to a\.example\.com, b\.example\.com/);
    assert.match(questionFor({ name: 'Notes', wasAllowed: true, powers: [], remark: null }).title, /changed\. Allow it again/);
});

test('the name of a folder is safe in an address too', () => {
    assert.deepEqual(['notes', 'my-panel-2'].map(isPlainName), [true, true]);
    for (const wrong of ['', 'Notes', '1st', 'a b', 'a.b', 'a--b', 'xn--a', 'a-', '-a', '..', 'a/b', 'x'.repeat(41)]) assert.equal(isPlainName(wrong), false, wrong);
});

const PAGE = '<p>Hello</p>';
function setUp({ readsFolder = true, saved = {} } = {}) {
    const root = mkdtempSync(path.join(tmpdir(), 'dram-panels-'));
    const folder = path.join(root, 'panels');
    const news = [];
    const settings = { isFull: false, get: (key) => saved[key], set: async (key, value) => { if (settings.isFull) return false; saved[key] = value; return true; } };
    const write = (id, files) => {
        for (const [name, text] of Object.entries(files)) {
            mkdirSync(path.dirname(path.join(folder, id, name)), { recursive: true });
            writeFileSync(path.join(folder, id, name), typeof text === 'string' ? text : JSON.stringify(text));
        }
    };
    const panels = new Panels({ folder, readsFolder, settings, onChange: (overview) => news.push(overview) });
    const find = (id) => panels.overview().panels.find((each) => each.id === id);
    return { root, folder, news, saved, settings, write, panels, find, end: () => rmSync(root, { recursive: true, force: true }) };
}

test('a yes is for exactly these files, and for nothing that comes later', async () => {
    const at = setUp();
    at.write('notes', { 'panel.json': { name: 'Notes', powers: ['save'] }, 'index.html': PAGE, 'js/a.js': '1' });
    await at.panels.start();
    const { version, isAllowed, wasAllowed } = at.find('notes');
    assert.deepEqual([isAllowed, wasAllowed], [false, false]);
    assert.throws(() => at.panels.open('notes', version, false), /needs your yes/);
    assert.deepEqual(at.panels.powersOf(at.panels.open('notes', version, true)), []);

    await at.panels.allow('notes', version);
    const run = at.panels.open('notes', version, false);
    assert.deepEqual([at.panels.powersOf(run), at.news.at(-1).panels[0].isAllowed], [['save'], true]);

    // Each of these is other content: a changed file, a new one, and one with another name.
    for (const change of [{ 'js/a.js': '2' }, { 'js/a.js': '1', 'js/b.js': '' }]) {
        at.write('notes', change);
        await at.panels.reload();
        const now = at.find('notes');
        assert.deepEqual([now.version === version, now.isAllowed, now.wasAllowed], [false, false, true]);
        assert.throws(() => at.panels.open('notes', now.version, false), /needs your yes/);
        assert.throws(() => at.panels.open('notes', version, false), /changed a moment ago/);
        await assert.rejects(at.panels.allow('notes', version), /changed a moment ago/);
    }
    assert.deepEqual([at.panels.powersOf(run), run.content.files.get('js/a.js').toString()], [['save'], '1'], 'what runs is what was allowed');

    at.panels.close(run.id);
    assert.deepEqual([at.panels.powersOf(run), run.stop.signal.aborted], [[], true]);
    at.end();
});

test('a file that changes between the question and the answer is not allowed', async () => {
    const at = setUp();
    at.write('notes', { 'panel.json': { name: 'Notes', powers: ['save'] }, 'index.html': PAGE });
    await at.panels.start();
    const { version } = at.find('notes');
    at.write('notes', { 'index.html': 'other' });
    await assert.rejects(at.panels.allow('notes', version), /changed a moment ago/);
    assert.equal(at.find('notes').isAllowed, false);
    at.end();
});

test('a yes lasts over a restart, can be taken back, and counts only when it was kept', async () => {
    const at = setUp();
    at.write('notes', { 'panel.json': { name: 'Notes', powers: ['save'] }, 'index.html': PAGE });
    await at.panels.start();
    const { version } = at.find('notes');
    at.settings.isFull = true;
    await assert.rejects(at.panels.allow('notes', version), /could not keep your answer/);
    assert.equal(at.find('notes').isAllowed, false);
    at.settings.isFull = false;
    await at.panels.allow('notes', version);

    const next = new Panels({ folder: at.folder, readsFolder: true, settings: at.settings, onChange() { } });
    await next.start();
    const run = next.open('notes', version, false);
    assert.deepEqual(next.powersOf(run), ['save']);
    await next.takeBack('notes');
    assert.deepEqual([next.powersOf(run), run.stop.signal.aborted, next.overview().panels[0].wasAllowed], [[], true, false]);
    at.end();
});

test('a mistake keeps the last good files, and says what is wrong', async () => {
    const at = setUp();
    at.write('notes', { 'panel.json': { name: 'Notes' }, 'index.html': PAGE });
    at.write('empty', { 'panel.json': { name: 'Empty' } });
    at.write('Bad Name', { 'panel.json': { name: 'B' }, 'index.html': PAGE });
    at.write('own', { 'panel.json': { name: 'O' }, 'index.html': PAGE, 'dram/theme.css': '' });
    at.write('.git', { config: '' });
    writeFileSync(path.join(at.folder, 'readme.txt'), 'not a panel');
    await at.panels.start();
    assert.deepEqual(at.panels.overview().panels.map(({ id }) => id).sort(), ['Bad Name', 'empty', 'notes', 'own']);
    assert.match(at.find('empty').mistake, /no index\.html/);
    assert.match(at.find('Bad Name').mistake, /small letters/);
    assert.match(at.find('own').mistake, /name for DRAM's own files/);
    const { version } = at.find('notes');
    at.write('notes', { 'panel.json': '{' });
    await at.panels.reload();
    assert.match(at.find('notes').mistake, /panel\.json is not correct JSON/);
    assert.equal(at.panels.open('notes', version, false).content.version, version);
    at.end();
});

test('a panel has only files of its own', { skip: process.platform === 'win32' && 'Links need more rights on Windows' }, async () => {
    const at = setUp();
    at.write('notes', { 'panel.json': { name: 'Notes' }, 'index.html': PAGE });
    writeFileSync(path.join(at.root, 'secret'), 'key');
    symlinkSync(path.join(at.root, 'secret'), path.join(at.folder, 'notes', 'file.txt'));
    await at.panels.start();
    assert.match(at.find('notes').mistake, /link to another place/);
    at.end();
});

test('a folder that leads elsewhere is refused inside a panel', async () => {
    const at = setUp();
    at.write('notes', { 'panel.json': { name: 'Notes' }, 'index.html': PAGE });
    mkdirSync(path.join(at.root, 'private'));
    symlinkSync(path.join(at.root, 'private'), path.join(at.folder, 'notes', 'more'), 'junction');
    await at.panels.start();
    assert.match(at.find('notes').mistake, /link to another place/);
    at.end();
});

test('safe mode leaves every panel out, and writes nothing', async () => {
    const at = setUp({ readsFolder: false });
    at.write('notes', { 'panel.json': { name: 'Notes' }, 'index.html': PAGE });
    await at.panels.start();
    await at.panels.reload();
    assert.deepEqual(at.panels.overview(), { folder: at.folder, readsFolder: false, panels: [] });
    assert.throws(() => at.panels.open('notes', 'x', false), /safe mode/);
    await assert.rejects(at.panels.make('src/main/panels/example'), /safe mode/);
    await assert.rejects(at.panels.remove('notes', async () => assert.fail()), /safe mode/);
    at.end();
});

test('a new panel gets its own name, and a removed one takes its yes along', async () => {
    const at = setUp();
    await at.panels.start();
    const first = await at.panels.make('src/main/panels/example');
    writeFileSync(path.join(first, 'mine.txt'), 'mine');
    const second = await at.panels.make('src/main/panels/example');
    assert.deepEqual([first, second].map((each) => path.basename(each)), ['my-panel', 'my-panel-2']);
    assert.ok(existsSync(path.join(first, 'mine.txt')));
    assert.deepEqual(at.panels.overview().panels.map(({ mistake }) => mistake), [null, null], 'the example is right');
    await at.panels.allow('my-panel', at.find('my-panel').version);
    const run = at.panels.open('my-panel', at.find('my-panel').version, false);
    await assert.rejects(at.panels.remove('../panels', async () => assert.fail()), /not there/);
    await at.panels.remove('my-panel', async (folder) => rmSync(folder, { recursive: true }));
    assert.deepEqual([at.saved['interface.panels'], at.panels.run(run.id), at.panels.overview().panels.length], [{}, null, 1]);
    at.end();
});

test('a file that is saved deep in a panel is seen, and what git or an editor keeps there is not', async () => {
    const at = setUp();
    at.write('notes', { 'js/a.js': '1', '.git/index': '1' });
    let saves = 0;
    const watch = new FolderWatch(at.folder, () => { saves++; }, assert.fail, 6);
    watch.start();
    const until = async (isTrue) => { for (const end = Date.now() + 5000; !isTrue() && Date.now() < end;) await new Promise((resolve) => setTimeout(resolve, 20)); };
    await new Promise((resolve) => watch.watcher.once('ready', resolve));
    at.write('notes', { '.git/index': '2' });
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal(saves, 0);
    at.write('notes', { 'js/a.js': '2' });
    await until(() => saves > 0);
    assert.equal(saves, 1);
    await watch.stop();
    at.end();
});

test('the docs show a panel that works', async () => {
    const at = setUp();
    const blocks = [...readFileSync('docs/PANELS.md', 'utf8').matchAll(/```(json|html)\n([\s\S]*?)```/g)];
    at.write('example', { 'panel.json': blocks.find(([, kind]) => kind === 'json')[2], 'index.html': blocks.find(([, kind]) => kind === 'html')[2] });
    await at.panels.start();
    assert.equal(at.find('example').mistake, null);
    at.end();
});

// ---- Powers ------------------------------------------------------------------

function withPowers(powers, fetch) {
    const root = mkdtempSync(path.join(tmpdir(), 'dram-powers-'));
    const run = { id: 'r', panelId: 'notes', content: { info: { name: 'Notes', powers: ['save', 'read-chat', 'write-message', 'network:api.example.com', 'network:cdn.example.com'] } }, stop: new AbortController() };
    const asked = [];
    const given = { powers };
    const all = new PanelPowers({ panels: { powersOf: () => given.powers }, dataFolder: path.join(root, 'panel-data'), askPage: async (_run, ask) => { asked.push(ask); return { title: 'T', messages: [] }; }, fetch });
    return { root, run, asked, given, use: (what, value) => all.use(run, what, value), end: () => rmSync(root, { recursive: true, force: true }) };
}

test('each use needs its power at that moment', async () => {
    const at = withPowers([]);
    for (const [what, value] of [['read-chat'], ['write-message', 'x'], ['load'], ['save', 1], ['fetch', { url: 'https://api.example.com' }]]) await assert.rejects(at.use(what, value), /has not given this panel the power/, what);
    for (const what of ['keys', 'constructor', undefined, {}]) await assert.rejects(at.use(what), /nothing with this name/);
    at.given.powers = ['read-chat', 'write-message'];
    assert.deepEqual(await at.use('read-chat'), { title: 'T', messages: [] });
    await at.use('write-message', 'Hello');
    for (const wrong of ['', 5, null, 'x'.repeat(20_001)]) await assert.rejects(at.use('write-message', wrong), /needs text/);
    assert.deepEqual(at.asked, [{ kind: 'read-chat' }, { kind: 'write-message', text: 'Hello', panel: 'Notes' }]);
    assert.deepEqual(await at.use('powers'), ['read-chat', 'write-message']);
    at.end();
});

test('a panel keeps one file of its own', async () => {
    const at = withPowers(['save']);
    assert.equal(await at.use('load'), null);
    await Promise.all([at.use('save', { a: 1 }), at.use('save', { a: 2 })]);
    assert.deepEqual(await at.use('load'), { a: 2 });
    assert.deepEqual(readdirSync(path.join(at.root, 'panel-data')), ['notes.json']);
    await assert.rejects(at.use('save', 'x'.repeat(1024 * 1024)), /at most 1 MB/);
    await assert.rejects(at.use('save', undefined), /written as JSON/);
    assert.deepEqual(await at.use('load'), { a: 2 });
    writeFileSync(path.join(at.root, 'panel-data', 'notes.json'), '{');
    await assert.rejects(at.use('load'), /cannot be read/);
    at.end();
});

test('a panel reaches only the servers that were allowed, also when one sends it on', async () => {
    const calls = [];
    const answers = [];
    const at = withPowers(['network:api.example.com', 'network:cdn.example.com'], async (url, init) => { calls.push([String(url), init.method, init.headers, init.body]); return answers.shift(); });
    for (const url of ['http://api.example.com', 'https://api.example.com:8443/', 'https://me:pw@api.example.com/', 'file:///c:/x', 'https://other.example.com', 'https://api.example.com.evil.test', 'https://api.example.com@evil.test', 'nothing', 'dram://app/index.html']) {
        await assert.rejects(at.use('fetch', { url }), /only addresses|has not (asked|given)|not a full web address/, url);
    }
    for (const options of [{ method: 'TRACE' }, { headers: { a: 1 } }, { body: {} }, 5]) await assert.rejects(at.use('fetch', { url: 'https://api.example.com', options }), /must be/);
    assert.deepEqual(calls, [], 'none of these left DRAM');

    answers.push(new Response('{"t":1}', { status: 201, headers: { 'content-type': 'application/json' } }));
    assert.deepEqual(await at.use('fetch', { url: 'https://api.example.com/a', options: { method: 'post', headers: { 'X-Key': 'k' }, body: 'b' } }), { ok: true, status: 201, type: 'application/json', text: '{"t":1}' });
    const to = (place, status = 302) => new Response(null, { status, headers: { location: place } });
    answers.push(to('https://evil.test/?q=secret'));
    await assert.rejects(at.use('fetch', { url: 'https://api.example.com/b' }), /sends this on to evil\.test, which the user has not allowed/);
    answers.push(to('http://cdn.example.com/'));
    await assert.rejects(at.use('fetch', { url: 'https://api.example.com/c' }), /only addresses/);
    answers.push(to('https://cdn.example.com/d'), new Response('ok'));
    assert.equal((await at.use('fetch', { url: 'https://api.example.com/d', options: { method: 'POST', headers: { 'X-Key': 'k' }, body: 'b' } })).text, 'ok');
    assert.deepEqual(calls.at(-1), ['https://cdn.example.com/d', 'GET', {}, undefined], 'a key for one server does not go to the next one');
    answers.push(...Array.from({ length: 6 }, () => to('/again')));
    await assert.rejects(at.use('fetch', { url: 'https://api.example.com/e' }), /too many times/);
    answers.push(new Response('x'.repeat(5 * 1024 * 1024 + 1)));
    await assert.rejects(at.use('fetch', { url: 'https://api.example.com/f' }), /larger than 5 MB/);
    at.end();
});

test('taking the powers back stops what a panel is waiting for', async () => {
    const at = withPowers(['network:api.example.com'], (_url, { signal }) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason))));
    const waiting = Array.from({ length: 6 }, () => at.use('fetch', { url: 'https://api.example.com/' }));
    await assert.rejects(at.use('fetch', { url: 'https://api.example.com/' }), /at most 6 answers at once/);
    at.run.stop.abort();
    for (const each of waiting) await assert.rejects(each, /powers were taken back/);
    at.end();
});

// ---- DRAM's page ---------------------------------------------------------------

test('the page names a panel, never a place on the disk', async () => {
    const at = setUp();
    at.write('notes', { 'panel.json': { name: 'Notes' }, 'index.html': PAGE });
    await at.panels.start();
    const handlers = {};
    const opened = [];
    const ipc = { handle: (name, run) => { handlers[name] = run; }, on: (name, run) => { handlers[name] = run; } };
    registerPanelHandlers(ipc, { panels: at.panels, guests: {}, questions: {}, example: '', open: async (place) => { opened.push(place); return ''; }, putAway: async (place) => { opened.push(place); }, onFolder() { } });
    for (const id of ['..', '../notes', 'C:\\', 'missing']) {
        await assert.rejects(handlers['panels:openFolder']({}, id), /not there/, id);
        await assert.rejects(handlers['panels:remove']({}, id), /not there/, id);
    }
    await handlers['panels:openFolder']({}, 'notes');
    await handlers['panels:openFolder']({}, null);
    assert.deepEqual(opened, [path.join(at.folder, 'notes'), at.folder]);
    at.end();
});

test('DRAM asks again whenever the answer may not hold any more', () => {
    const panel = { version: '2', isAllowed: false };
    assert.equal(modeFor({ version: null, isAllowed: false }, null), 'broken');
    assert.equal(modeFor({ ...panel, isAllowed: true }, { version: '2', mode: 'bare' }), 'full');
    assert.equal(modeFor(panel, null), 'question');
    assert.equal(modeFor(panel, { version: '2', mode: 'full' }), 'question', 'it was taken back');
    assert.equal(modeFor(panel, { version: '2', mode: 'bare' }), 'bare');
    assert.equal(modeFor(panel, { version: '1', mode: 'bare' }), 'question', 'other files');
    assert.equal(statusOf({ mistake: null }, 'full'), '');
    assert.match(statusOf({ mistake: 'Wrong.' }, 'bare'), /last good ones stay\. Wrong\. This panel runs without/);
});

test('Settings says what each panel may do', () => {
    const panel = { about: null, powers: [{ id: 'save', text: 'Keep.' }], remark: null, isAllowed: true, wasAllowed: false, mistake: null, version: '1' };
    assert.deepEqual(panelLines(panel), ['You allowed this: Keep.']);
    assert.deepEqual(panelLines({ ...panel, powers: [] }), ['Shows only its own content.']);
    assert.match(panelLines({ ...panel, isAllowed: false })[0], /have not allowed it: Keep/);
    assert.match(panelLines({ ...panel, isAllowed: false, wasAllowed: true })[0], /changed since you allowed it/);
    assert.deepEqual(panelLines({ ...panel, version: null, powers: [], mistake: 'No.' }), ['Cannot be shown. No.']);
});

test('there is one panel at a time, and each has a command', () => {
    const open = new Set();
    const closed = [];
    const make = (id) => ({ id, title: id, group: 'Panels', isOpen: () => open.has(id), open: () => { closeOtherPanels(id); open.add(id); }, close: (isReplaced) => { closed.push([id, isReplaced]); open.delete(id); } });
    registerSidePanels('one', () => [make('a')]);
    registerSidePanels('two', () => [make('b')]);
    let isSeen = true;
    document.querySelector = (selector) => (selector === '#chat-view' ? { classList: { contains: () => isSeen } } : null);
    const run = (id) => allActions().find((each) => each.id === id).run();
    run('a');
    run('b');
    assert.deepEqual([[...open], closed], [['b'], [['a', true]]]);
    isSeen = false;
    run('b');
    assert.deepEqual([...open], ['b'], 'it is behind another page, so the user wants to see it');
    isSeen = true;
    run('b');
    assert.deepEqual([[...open], closed.at(-1)], [[], ['b', false]]);
});
