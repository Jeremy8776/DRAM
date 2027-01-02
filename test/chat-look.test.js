/** What a message looks like: its lines, its code, and saved messages that hold more than words. */
import assert from 'node:assert/strict';
import test from 'node:test';

import { Node } from './helpers/fake-page.mjs';
import { cleanHistory, wordsOfUser } from '../runtime/main/engine/backends/openclaw-history.js';

const { elements } = await import('../runtime/renderer/modules/elements.js');
const { state } = await import('../runtime/renderer/modules/state.js');
const { renderMarkdown } = await import('../runtime/renderer/modules/markdown.js');
const { renderCodeBlock } = await import('../runtime/renderer/modules/code-blocks.js');
const { addMessage } = await import('../runtime/renderer/modules/renderer.js');
const { expectHistory, showHistory } = await import('../runtime/renderer/modules/chat-history.js');

const render = (text) => renderMarkdown(text, (_language, code) => `<pre>${code.trim()}</pre>`);

test('lists, with lists inside them', () => {
    assert.equal(render('Before\n\n- one\n  - *in*\n- two\n\nAfter'), 'Before<ul><li>one<ul><li><em>in</em></li></ul></li><li>two</li></ul>After');
    assert.equal(render('1. a\n\n2. b'), '<ol><li>a</li><li>b</li></ol>');
    assert.equal(render('1. a\n```\nx\n```\n2. b'), '<ol><li>a</li></ol><pre>x</pre><ol start="2"><li>b</li></ol>');
    assert.equal(render('- a\n  goes on\n1. b'), '<ul><li>a<br>goes on</li></ul><ol><li>b</li></ol>');
});

test('tables, quotes and rules', () => {
    assert.equal(render('| a | b |\n|---|:-:|\n| 1 | **2** |\n| 3 |'),
        '<div class="table-scroll"><table><thead><tr><th>a</th><th>b</th></tr></thead><tbody><tr><td>1</td><td><strong>2</strong></td></tr><tr><td>3</td><td></td></tr></tbody></table></div>');
    assert.equal(render('> one\n> two\n---\nend'), '<blockquote>one<br>two</blockquote><hr>end');
    assert.equal(render('a | b\nc'), 'a | b<br>c');
});

test('a star in one line does not reach into the next, and ordinary lines keep their breaks', () => {
    assert.equal(render('2 * 3\n4 * 5\n\nlast'), '2 * 3<br>4 * 5<br><br>last');
    assert.equal(render('- 2 * 3\n- 4 * 5'), '<ul><li>2 * 3</li><li>4 * 5</li></ul>');
});

test('code inside a line stays in it, and a list cannot bring in markup', () => {
    assert.equal(render('a\n`x`\nb'), 'a<br><code>x</code><br>b');
    assert.equal(render('- <b onclick="x">'), '<ul><li>&lt;b onclick=&quot;x&quot;&gt;</li></ul>');
});

test('short code is shown whole, and long code says that it is cut', () => {
    const short = renderCodeBlock('js', 'let a;\nlet b;\n');
    assert.ok(short.includes('>let a;\nlet b;</code>'), short);
    assert.ok(!short.includes('code-block-hint'));
    assert.ok(!/>\s*\n/.test(short), 'a line break between the tags would be a hole in the message');
    const long = renderCodeBlock('', Array.from({ length: 40 }, (_, line) => `line ${line + 1}`).join('\n'));
    assert.ok(long.includes('First 20 of 40 lines'));
    assert.ok(long.includes('line 20<') && !long.includes('line 21'));
});

const show = (...messages) => {
    elements.messages = new Node();
    state.sessionKey = 'main';
    state.messages = [];
    expectHistory();
    showHistory(messages);
    return state.messages;
};

test('thoughts and tools in a saved message are not shown as [object Object]', () => {
    const shown = show(
        { role: 'user', content: [{ type: 'text', text: 'hi' }, { type: 'image', data: 'QUJD', mimeType: 'image/png' }] },
        { role: 'assistant', content: [{ type: 'toolCall', name: 'exec', arguments: {} }] },
        { role: 'assistant', content: [{ type: 'thinking', thinking: 'hm' }, { type: 'text', text: 'hello' }] },
        { role: 'user', content: [{ type: 'image', data: 'QUJD', mimeType: 'image/png" onerror="x' }] }
    );
    assert.deepEqual(shown.map(({ content }) => content), ['hi', 'hello']);
    assert.deepEqual(shown[0].meta.images, ['data:image/png;base64,QUJD']);
});

test('the name of the agent is above its words, and the user has no label', () => {
    elements.messages = new Node();
    state.messages = [];
    addMessage('assistant', 'yes');
    addMessage('user', 'thanks');
    const [reply, words] = elements.messages.children.map(({ innerHTML }) => innerHTML);
    assert.match(reply, /^<div class="message-speaker">[^<]+<\/div><div class="message-content">yes</);
    assert.ok(!/\/\/|message-speaker/.test(words), words);
});

const INFO = 'Conversation info (untrusted metadata):\n```json\n{\n  "message_id": "1",\n  "sender": "cli"\n}\n```\n\n';

test('what OpenClaw wrote around the words of the user is taken off', () => {
    const time = '[Fri 2026-02-20 18:39 GMT] ';
    assert.equal(wordsOfUser(`System: [2026-02-20 18:42:53 GMT] A gateway connected.\n\n${INFO}${time}hello\n[1] two`), 'hello\n[1] two');
    for (const own of ['System: [x] is mine', '[Friday] plan', 'Notes (untrusted): none', '```json\n{}\n```']) assert.equal(wordsOfUser(own), own);
});

test('its history keeps every other message, and drops those that hold no words of anybody', () => {
    const tool = { role: 'toolResult', content: [{ type: 'text', text: 'out' }] };
    const picture = { type: 'image', data: 'QUJD', mimeType: 'image/png' };
    const saved = {
        sessionKey: 'main',
        messages: [
            { role: 'user', content: `${INFO}a` },
            { role: 'user', content: [{ type: 'text', text: INFO }] },
            { role: 'user', content: [{ type: 'text', text: INFO }, picture] },
            tool,
            { role: 'assistant', content: 'NO_REPLY' },
            { role: 'assistant', id: 7, content: [{ type: 'thinking', thinking: 'hm' }, { type: 'text', text: '[[reply_to_current]] b' }] }
        ]
    };
    const before = structuredClone(saved);
    assert.deepEqual(cleanHistory(saved), {
        sessionKey: 'main',
        messages: [{ role: 'user', content: 'a' }, { role: 'user', content: [picture] }, tool, { role: 'assistant', id: 7, content: [{ type: 'thinking', thinking: 'hm' }, { type: 'text', text: 'b' }] }]
    });
    assert.deepEqual(saved, before, 'the engine keeps its own');
    assert.equal(cleanHistory(null), null);
});

test('tries that failed come back as one failure, and not at all when an answer came', () => {
    const failed = (errorMessage) => ({ role: 'assistant', content: [], stopReason: 'error', errorMessage });
    const user = { role: 'user', content: 'hi' };
    const roles = (messages) => cleanHistory({ messages }).messages.map(({ role, content, failed: isFailed }) => [role, isFailed ? content : null]);
    assert.deepEqual(roles([user, failed('one'), failed('two')]), [['user', null], ['assistant', 'two']]);
    assert.deepEqual(roles([user, failed('one'), { role: 'assistant', content: [{ type: 'text', text: 'hello' }] }]), [['user', null], ['assistant', null]]);
});

test('a block ends where as many backticks stand as at its start, and an open one is code already', () => {
    assert.equal(render('````md\n```js\nx\n```\n````\nend'), '<pre>```js\nx\n```</pre>end');
    assert.equal(render('Before\n```js\nlet a = "<b>";'), 'Before<pre>let a = "<b>";</pre>');
    const open = renderMarkdown('```js\nlet a;', renderCodeBlock);
    assert.ok(open.includes('let a;') && !open.includes('<button'), 'nobody copies half of it');
});

test('the same code keeps its buttons when the reply is drawn again', () => {
    const idOf = (html) => /data-code-id="([^"]+)"/.exec(html)[1];
    assert.equal(idOf(renderCodeBlock('js', 'let same;')), idOf(renderCodeBlock('js', 'let same;')));
    assert.notEqual(idOf(renderCodeBlock('js', 'let same;')), idOf(renderCodeBlock('js', 'let other;')));
});

test('the plan of a team is a list of its tasks, also while it is written', () => {
    const plan = renderCodeBlock('team', '[{ "id": "a", "title": "Doors <b>\\"x\\"</b>" }, { "title": "Roof" }]');
    assert.ok(plan.includes('<li>Doors &lt;b&gt;&quot;x&quot;&lt;/b&gt;</li><li>Roof</li>'), plan);
    assert.ok(renderCodeBlock('team', '[{ "title": "Doors" }, { "tit', true).includes('Writing the plan</span></div><ol class="team-block-list"><li>Doors</li></ol>'));
});

test('an empty chat offers only what its agent can do', async () => {
    const { startsFor, startText } = await import('../runtime/renderer/modules/chat-start-text.js');
    const ids = (engine) => startsFor(engine).map(({ id }) => id);
    assert.deepEqual(ids(null), ['agent', 'saved', 'commands']);
    assert.deepEqual(ids({ name: 'ONE', usesFolder: true }), ['team', 'saved', 'commands']);
    assert.deepEqual(ids({ name: 'TWO', usesFolder: false }), ['agent', 'saved', 'commands']);
    assert.equal(startText({ name: 'ONE', usesFolder: true }, 'C:\\work\\shop', false), 'ONE works in shop');
    assert.equal(startText(null, '', true), 'The agent of this chat is not there any more');
});
