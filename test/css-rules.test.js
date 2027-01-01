/** Faults in the style sheets that nobody sees until a screen looks wrong. */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const root = 'src/renderer';
const filesWith = (ends) => readdirSync(root, { recursive: true }).filter((name) => ends.some((end) => name.endsWith(end)))
    .map((name) => ({ name: name.replaceAll('\\', '/'), text: readFileSync(path.join(root, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '') }));

const sheets = filesWith(['.css']);
const sources = [...sheets, ...filesWith(['.ts', '.html'])];

test('every CSS variable that is used is set somewhere', () => {
    const set = new Set(sources.flatMap(({ text }) => [...text.matchAll(/(--[\w-]+)['"]?\s*[:,]/g)].map(([, name]) => name)));
    // A use with a second value after the comma does not need the first.
    const missing = sources.flatMap(({ name, text }) => [...text.matchAll(/var\(\s*(--[\w-]+)\s*\)/g)].filter(([, used]) => !set.has(used)).map(([, used]) => `${name}: ${used}`));
    assert.deepEqual(missing, []);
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
