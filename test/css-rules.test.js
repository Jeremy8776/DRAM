/** Faults in the style sheets that nobody sees until a screen looks wrong. */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const root = 'src/renderer';
const filesWith = (ends) => readdirSync(root, { recursive: true }).filter((name) => ends.some((end) => name.endsWith(end)))
    .map((name) => ({ name: name.replaceAll('\\', '/'), text: readFileSync(path.join(root, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '') }));

const { themeCss } = await import('../runtime/main/themes/theme-css.js');
const { readTheme } = await import('../runtime/main/themes/theme-format.js');
const own = readTheme(readFileSync('src/main/themes/built-in/dram.json', 'utf8'), {});

const sheets = filesWith(['.css']);
const pages = filesWith(['.ts', '.html']);
const sources = [...sheets, ...pages, { name: 'theme.css', text: themeCss(own) }];

test('every CSS variable that is used is set somewhere', () => {
    const set = new Set(sources.flatMap(({ text }) => [...text.matchAll(/(--[\w-]+)['"]?\s*[:,]/g)].map(([, name]) => name)));
    // A use with a second value after the comma does not need the first.
    const missing = sources.flatMap(({ name, text }) => [...text.matchAll(/var\(\s*(--[\w-]+)\s*\)/g)].filter(([, used]) => !set.has(used)).map(([, used]) => `${name}: ${used}`));
    assert.deepEqual(missing, []);
});

test('only a theme has colours, so that it changes all of DRAM', () => {
    // A mask needs any colour that is not see-through, and a QR code is read on white. The set-up page is not in use.
    const isFine = (name, line) => /mask/.test(line) || (/qr-container|color: #666/.test(line) && name.includes('plugin-config')) || name === 'setup-engine.html';
    const colour = /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3})\b(?!;?['"]?\))|\b(?:rgba?|hsla?)\(|:\s*(?:white|black)\b/i;
    const found = [...sheets, ...pages].flatMap(({ name, text }) => text.split('\n').filter((line) => colour.test(line) && !isFine(name, line)).map((line) => `${name}: ${line.trim().slice(0, 100)}`));
    assert.deepEqual(found.filter((line) => !/wizard-steps\.css: background: #fff;/.test(line)), []);
});

test('scrollbars are styled in one way, or the system draws its own with arrow buttons', () => {
    const found = sheets.filter(({ text }) => /scrollbar-width:\s*(thin|auto)|scrollbar-color:/.test(text)).map(({ name }) => name);
    assert.deepEqual(found, []);
});

test('the words of the user start at the left, and nothing stands above the top of the window', () => {
    const sheet = (name) => sheets.find((each) => each.name === `css/${name}.css`).text;
    assert.ok(!/text-align:\s*right/.test(sheet('messages') + sheet('message-text')));
    const [, popover] = /\.connection-popover \{([^}]*)\}/.exec(sheet('sidebar'));
    assert.ok(!/top:\s*-/.test(popover), popover);
});

test('a theme can change the size of every text and corner', () => {
    // A length of 99 pixels or more makes a shape fully round, and that is no corner.
    const size = /(?:font-size|radius|--text-\w+|--radius[\w-]*)["']?:\s*([^;"]*)/g;
    const isFixed = (value) => /[\d.](?:px|r?em|pt|vw)\b/.test(value.replace(/calc\((?:[\d.]+(?:px|rem)|clamp\([^)]*\)) \* var\(--(?:text|corner)-scale\)\)/g, '').replace(/\b(?:99|\d{3,})px/g, ''));
    const found = [...sheets, ...pages, { name: 'panel.css', text: readFileSync('src/main/panels/panel.css', 'utf8') }].filter(({ name }) => name !== 'setup-engine.html')
        .flatMap(({ name, text }) => [...text.matchAll(size)].filter(([, value]) => isFixed(value)).map(([all]) => `${name}: ${all}`));
    assert.deepEqual(found, []);
    for (const scale of ['text', 'corner']) assert.ok(sheets.some(({ text }) => text.includes(`* var(--${scale}-scale)`)));
});
