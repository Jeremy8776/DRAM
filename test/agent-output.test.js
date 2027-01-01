/** Text and pages made by an agent must not reach DRAM's own powers. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import { createIpcOrchestrator, isTrustedSender } from '../runtime/main/ipc-sender.js';
import { renderMarkdown } from '../runtime/renderer/modules/markdown.js';
import { escapeHtml } from '../runtime/renderer/modules/utils.js';

const render = (text) => renderMarkdown(text, (language, code) => `<pre class="${language}">${escapeHtml(code)}</pre>`);
/** Names of every attribute in the HTML, as a browser reads them. */
const attributes = (html) => [...html.matchAll(/<[a-z][a-z0-9]*((?:\s+[a-z-]+(?:="[^"]*")?)*)\s*>/gi)].flatMap(([, list]) => [...list.matchAll(/([a-z-]+)(?:="[^"]*")?/gi)].map(([, name]) => name));

test('ordinary formatting still works', () => {
    assert.equal(render('# Title\n**bold** _it_ `a < b`'), '<h1>Title</h1><br><strong>bold</strong> <em>it</em> <code>a &lt; b</code>');
    assert.equal(render('```js\nlet a = "<b>";\n```'), '<pre class="js">let a = &quot;&lt;b&gt;&quot;;\n</pre>');
    assert.equal(render(''), '');
});

test('a link keeps its address, shows where it goes, and cannot add an attribute', () => {
    assert.equal(render('[docs](https://x.test/a_b_c?d=1&e=2)'),
        '<a href="https://x.test/a_b_c?d=1&amp;e=2" title="https://x.test/a_b_c?d=1&amp;e=2" target="_blank" rel="noopener">docs</a>');
    const html = render('[x](https://a.test/"onmouseover="alert`1`)');
    assert.deepEqual(attributes(html), ['href', 'title', 'target', 'rel']);
    for (const address of ['javascript:alert(1', ' JavaScript:x', 'file:///c:/x', '//evil.test', 'data:text/html,x', 'dram://app/x']) {
        assert.equal(render(`[x](${address})`), '<u>x</u>', address);
    }
});

test('raw HTML is text, and an SVG is an image that runs nothing', () => {
    assert.equal(render('<img src=x onerror=alert(1)>'), '&lt;img src=x onerror=alert(1)&gt;');
    const html = render('<svg onload="alert(1)"><script>alert(2)</script><text>A "q" _b_ \ud800</text></svg>');
    assert.deepEqual(attributes(html), ['class', 'alt', 'src']);
    assert.ok(!/<svg|<script/i.test(html));
    const source = decodeURIComponent(/src="data:image\/svg\+xml,([^"]+)"/.exec(html)[1]);
    assert.match(source, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" onload=/);
    assert.match(render('```html\n<svg></svg>\n```'), /&lt;svg&gt;&lt;\/svg&gt;/);
});

test('a message cannot forge the marks that hold finished pieces', () => {
    assert.equal(render('\u00010\u0002 `\u00010\u0002`'), '0 <code>0</code>');
    assert.equal(render('[`code`](https://a.test/)').includes('><code>code</code></a>'), true);
});

test('only DRAM\'s own top page may send messages to the main process', () => {
    const from = (url, parent = null) => ({ senderFrame: { url, parent } });
    assert.equal(isTrustedSender(from('dram://app/index.html?session=main')), true);
    assert.equal(isTrustedSender(from('dram://app/index.html', {})), false);
    for (const url of ['about:srcdoc', '', 'http://127.0.0.1:18789/', 'dram://app.evil/', 'https://dram.app/', 'file:///dram/app']) {
        assert.equal(isTrustedSender(from(url)), false, url);
    }
    assert.equal(isTrustedSender({ senderFrame: null }), false);
});

test('every handler is behind that check', async () => {
    const handlers = {};
    const calls = [];
    const ipc = createIpcOrchestrator({ handle: (name, run) => { handlers[name] = run; }, on: (name, run) => { handlers[name] = run; } }, () => { });
    ipc.handle('a', (_event, value) => { calls.push(value); return value; });
    ipc.on('b', (_event, value) => { calls.push(value); });
    const good = { senderFrame: { url: 'dram://app/index.html', parent: null } };
    const bad = { senderFrame: { url: 'about:srcdoc', parent: {} } };
    assert.equal(await handlers.a(good, 1), 1);
    handlers.b(good, 2);
    await assert.rejects(handlers.a(bad, 3), /Not allowed/);
    handlers.b(bad, 4);
    assert.deepEqual(calls, [1, 2]);
});

test('the canvas frame starts without an origin, and commands cannot skip the question', () => {
    const page = fs.readFileSync(new URL('../src/renderer/index.html', import.meta.url), 'utf8');
    const [, powers] = /id="canvas-frame"\s+sandbox="([^"]*)"/.exec(page);
    assert.deepEqual(powers.split(' ').sort(), ['allow-forms', 'allow-modals', 'allow-scripts']);
    assert.ok(!fs.readFileSync(new URL('../src/main/ipc/app.ts', import.meta.url), 'utf8').includes('uiConfirmed'));
});
