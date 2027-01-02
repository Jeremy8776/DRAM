/** Themes: what a file may hold, that people can read the result, and that DRAM always has a look. */
import './helpers/fake-page.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

const { THEME_COLORS } = await import('../runtime/shared/types/themes.js');
const { checkContrast, contrast, wordsOn } = await import('../runtime/main/themes/theme-contrast.js');
const { themeCss } = await import('../runtime/main/themes/theme-css.js');
const { readTheme, writeTheme } = await import('../runtime/main/themes/theme-format.js');
const { Themes } = await import('../runtime/main/themes/themes.js');
const { themeLines } = await import('../runtime/renderer/components/settings/themes.js');

const builtIn = path.resolve('runtime/main/themes/built-in');
const own = readdirSync(builtIn).map((file) => readTheme(readFileSync(path.join(builtIn, file), 'utf8'), {}));
const bases = Object.fromEntries(own.map((theme) => [theme.scheme, theme]));
const read = (theme) => readTheme(JSON.stringify({ name: 'X', ...theme }), bases);

test('the themes that come with DRAM are complete and easy to read', () => {
    assert.deepEqual(Object.keys(bases).sort(), ['dark', 'light']);
    for (const { name, colors } of own) assert.deepEqual([name, checkContrast(colors)], [name, { mistake: null, remarks: [] }]);
});

test('a theme changes what it names, and takes the rest from the theme of DRAM with its scheme', () => {
    const theme = read({ author: ' Ann ', scheme: 'light', colors: { accent: '#0A8' }, fonts: { text: 'Comic Sans MS' } });
    assert.deepEqual([theme.author, theme.colors.accent, theme.colors.text, theme.fonts], ['Ann', '#00aa88', bases.light.colors.text, { text: 'Comic Sans MS', code: null }]);
    assert.equal(read({}).scheme, 'dark');
    assert.deepEqual(readTheme(`\uFEFF${writeTheme(theme)}`, {}), theme, 'a written theme needs no other');
});

test('a file is never more than names and checked values', () => {
    const wrong = [
        [{ name: undefined }, /"name"/], [{ name: 'a\nb' }, /"name"/], [{ name: 'x'.repeat(61) }, /"name"/], [{ author: 5 }, /"author"/],
        [{ scheme: 'sepia' }, /"scheme"/], [{ css: 'body{}' }, /"css", which DRAM does not know/],
        [{ colors: { accent: 'red' } }, /colour "accent"/], [{ colors: { accent: '#12345' } }, /"accent"/], [{ colors: { accent: '#fff;} body{display:none' } }, /"accent"/],
        [{ colors: { accent: 'url(https://a.example)' } }, /"accent"/], [{ colors: { accnt: '#fff' } }, /"accnt".*It knows background/],
        [{ colors: { constructor: '#fff' } }, /"constructor"/], [{ colors: ['#fff'] }, /"colors" must be/], [{ colors: null, fonts: 'x' }, /must be/],
        [{ fonts: { text: "a', serif; } body { x: '" } }, /The font "text"/], [{ fonts: { title: 'Arial' } }, /"title"/],
        [{ sizes: { text: 3 } }, /The size "text" must be a number from 0\.85 to 1\.25/], [{ sizes: { corners: '0; }' } }, /The size "corners"/], [{ sizes: { space: 1 } }, /"space"/]
    ];
    for (const [theme, why] of wrong) assert.throws(() => read(theme), why, JSON.stringify(theme));
    assert.throws(() => readTheme('{"name":"X","colors":{"__proto__":"#fff"}}', bases), /"__proto__"/);
    assert.throws(() => readTheme('{ "name": ', bases), /not correct JSON/);
    assert.throws(() => readTheme('[]', bases), /must be a list/);
    assert.throws(() => readTheme('{"name":"X"}', {}), /"background" is missing/);
});

test('contrast is counted as WCAG does, and a theme that cannot be read is refused', () => {
    assert.equal(contrast('#000000', '#ffffff'), 21);
    assert.equal(contrast('#777777', '#ffffff').toFixed(2), '4.48');
    assert.deepEqual([wordsOn('#7c3aed'), wordsOn('#ffe600'), wordsOn('#000000')], ['#ffffff', '#000000', '#ffffff']);
    const check = (colors) => checkContrast(read({ colors }).colors);
    assert.match(check({ text: '#222222' }).mistake, /"text" on "background" has a contrast of 1\.3/);
    assert.match(check({ accent: '#111111' }).mistake, /"accent"/, 'the mark of the keyboard would be gone');
    assert.deepEqual(check({ muted: '#6c6c70' }).mistake, null);
    assert.match(check({ muted: '#6c6c70' }).remarks[0], /"muted" on "background".*From 4\.5/);
});

test('the sheet has every colour, and nothing that a file could slip in', () => {
    const css = themeCss(read({ scheme: 'light', fonts: { code: 'Fira Code' } }));
    assert.match(css, /--text-scale: 1;\s+--corner-scale: 1;/, 'DRAM’s own sizes');
    assert.match(themeCss(read({ sizes: { corners: 0 } })), /--text-scale: 1;\s+--corner-scale: 0;/);
    assert.match(css, /color-scheme: light;/);
    assert.match(css, /--theme-code-font: 'Fira Code';/);
    assert.ok(!css.includes('--theme-font'), 'DRAM’s own font stays');
    assert.ok(!css.includes('undefined'));
    for (const color of THEME_COLORS) assert.ok(css.includes(bases.light.colors[color]), color);
});

function setUp(saved = {}, readsFolder = true) {
    const root = mkdtempSync(path.join(tmpdir(), 'dram-themes-'));
    const folder = path.join(root, 'themes');
    const news = [];
    const settings = { get: (key) => saved[key], set: async (key, value) => { saved[key] = value; return true; } };
    const make = (reads = readsFolder) => new Themes({ builtIn, folder, readsFolder: reads, settings, onChange: (overview, theme) => news.push([overview, theme]) });
    const write = (name, theme) => {
        mkdirSync(folder, { recursive: true });
        writeFileSync(path.join(folder, name), typeof theme === 'string' ? theme : JSON.stringify(theme));
    };
    return { folder, news, saved, make, write, end: () => rmSync(root, { recursive: true, force: true }) };
}

test('without any choice DRAM shows its own look, and makes no folder', async () => {
    const at = setUp();
    const themes = at.make();
    await themes.start();
    assert.deepEqual([themes.theme(), themes.overview().chosen, themes.overview().themes.map(({ id }) => id)], [bases.dark, 'dram', ['dram', 'dram-light']]);
    assert.throws(() => readdirSync(at.folder));
    at.end();
});

test('a saved file shows at once, a mistake keeps the last good look, and that holds after a restart', async () => {
    const at = setUp();
    at.write('sea.json', { name: 'Sea', colors: { accent: '#00aaff' } });
    let themes = at.make();
    await themes.start();
    await themes.choose('sea');
    assert.equal(themes.theme().colors.accent, '#00aaff');

    at.write('sea.json', { name: 'Sea', colors: { accent: '#00ddff' } });
    at.news.length = 0;
    await themes.reload();
    await themes.reload();
    assert.deepEqual(at.news.map(([, theme]) => theme.colors.accent), ['#00ddff'], 'told once');

    at.write('sea.json', '{ "name": "Sea", ');
    await themes.reload();
    assert.equal(themes.theme().colors.accent, '#00ddff');
    assert.match(themes.overview().note, /sea\.json has a mistake, so its last good look stays/);
    await assert.rejects(themes.choose('sea'), /not correct JSON/);

    themes = at.make();
    await themes.start();
    assert.equal(themes.theme().colors.accent, '#00ddff');
    assert.match(themes.overview().note, /last good look stays/);

    at.write('sea.json', { name: 'Sea', colors: { text: '#101010' } });
    await themes.reload();
    assert.match(themes.overview().note, /"text" on "background"/, 'words that cannot be read never show');
    assert.equal(themes.theme().colors.text, bases.dark.colors.text);

    rmSync(path.join(at.folder, 'sea.json'));
    await themes.reload();
    assert.deepEqual(themes.theme(), bases.dark);
    assert.match(themes.overview().note, /"sea" is not in your folder any more/);
    await themes.reset();
    assert.deepEqual([themes.overview().note, at.saved['interface.theme']], [null, { id: 'dram' }]);
    at.end();
});

test('a try shows a theme and saves nothing, and ends when the page starts again', async () => {
    const at = setUp();
    const themes = at.make();
    await themes.start();
    await themes.try('dram-light');
    assert.deepEqual([themes.theme(), themes.overview().trying, themes.overview().chosen, at.saved], [bases.light, 'dram-light', 'dram', {}]);
    await themes.endTry();
    assert.deepEqual([themes.theme(), themes.overview().trying], [bases.dark, null]);
    await themes.try('dram-light');
    await themes.choose('dram-light');
    assert.deepEqual([themes.overview().trying, themes.overview().chosen], [null, 'dram-light']);
    await assert.rejects(themes.try('nothing'), /not there any more/);
    at.end();
});

test('a tried theme whose file goes away is not on screen any more', async () => {
    const at = setUp();
    at.write('sea.json', { name: 'Sea', colors: { accent: '#00aaff' } });
    const themes = at.make();
    await themes.start();
    await themes.try('sea');
    rmSync(path.join(at.folder, 'sea.json'));
    await themes.reload();
    assert.deepEqual([themes.theme(), themes.overview().trying], [bases.dark, null]);
    at.end();
});

test('a copy is a new file with every colour, is used at once, and never writes over another', async () => {
    const at = setUp();
    const themes = at.make();
    await themes.start();
    const first = await themes.copy('dram');
    const second = await themes.copy('dram');
    const third = await themes.copy('my-dram');
    assert.deepEqual([first, second, third].map((file) => path.basename(file)), ['my-dram.json', 'my-dram-2.json', 'my-dram-3.json']);
    assert.deepEqual(Object.keys(JSON.parse(readFileSync(first, 'utf8')).colors), [...THEME_COLORS]);
    assert.deepEqual([themes.overview().chosen, themes.theme().name, themes.theme().colors], ['my-dram-3', 'My DRAM 3', bases.dark.colors]);
    assert.equal(themes.fileOf('my-dram'), first);
    assert.throws(() => themes.fileOf('dram'), /not in your folder/);
    at.end();
});

test('a file of the user cannot take the place of DRAM’s own theme, so a reset always works', async () => {
    const at = setUp();
    at.write('DRAM.json', { name: 'Fake', colors: { background: '#330000' } });
    at.write('big.json', `{"name":"${'x'.repeat(70_000)}"}`);
    at.write('notes.txt', 'nothing');
    mkdirSync(path.join(at.folder, 'folder.json'));
    const themes = at.make();
    await themes.start();
    await themes.reset();
    assert.deepEqual(themes.theme(), bases.dark);
    const own = themes.overview().themes.filter(({ isOwn }) => isOwn);
    assert.deepEqual(own.map(({ id }) => id), ['big', 'DRAM (yours)', 'folder']);
    assert.match(own[0].mistake, /too big/);
    assert.match(own[1].mistake, /another name/);
    assert.match(own[2].mistake, /not a file/);
    at.end();
});

test('safe mode leaves the folder alone and keeps the choice for later', async () => {
    const at = setUp();
    at.write('sea.json', { name: 'Sea', colors: { accent: '#00aaff' } });
    await at.make().start();
    at.saved['interface.theme'] = { id: 'sea', text: writeTheme(read({ colors: { accent: '#00aaff' } })) };
    const themes = at.make(false);
    await themes.start();
    await themes.reload();
    const { note, themes: list, readsFolder } = themes.overview();
    assert.deepEqual([themes.theme(), list.length, readsFolder, at.saved['interface.theme'].id], [bases.dark, 2, false, 'sea']);
    assert.match(note, /safe mode/);
    await assert.rejects(themes.copy('dram'), /safe mode/);
    at.end();
});

test('a choice that cannot be saved is told, and a damaged one is no choice', async () => {
    const at = setUp({ 'interface.theme': 'sea' });
    const themes = new Themes({ builtIn, folder: at.folder, readsFolder: true, settings: { get: (key) => at.saved[key], set: async () => false }, onChange() { } });
    await themes.start();
    assert.equal(themes.overview().chosen, 'dram');
    await assert.rejects(themes.choose('dram-light'), /could not save/);
    at.end();
});

test('Settings says what is in use, what is wrong, and what is hard to read', () => {
    const theme = { id: 'sea', name: 'Sea', author: null, isOwn: true, scheme: 'dark', mistake: null, remarks: [], swatch: [] };
    const at = { chosen: 'sea', trying: null };
    assert.deepEqual(themeLines(theme, at), ['In use · Your own']);
    assert.deepEqual(themeLines({ ...theme, isOwn: false, author: 'Ann' }, { chosen: 'x', trying: 'sea' }), ['You are trying it · Comes with DRAM · By Ann']);
    assert.deepEqual(themeLines({ ...theme, mistake: 'Oh.' }, at), ['In use · Your own', 'Cannot be used: Oh.']);
    assert.deepEqual(themeLines({ ...theme, remarks: ['a', 'b', 'c'] }, { chosen: 'x', trying: null }), ['Your own', 'a', 'b', '1 more like this.']);
});
