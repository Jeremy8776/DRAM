/** What an agent proposes for the memory, as the user sees it: the whole line, and a button that adds it. */
import assert from 'node:assert/strict';
import test from 'node:test';

import { Node } from './helpers/fake-page.mjs';

/** Knows its tag and its text, and finds by a class or a tag. */
class Part extends Node {
    handlers = {};
    constructor(tag) { super(); this.tag = tag; }
    set textContent(text) { this.text = text; }
    get textContent() { return this.text ?? ''; }
    all() { return this.children.flatMap((child) => [child, ...child.all()]); }
    querySelector(selector) { return this.all().find(({ tag, className }) => (selector[0] === '.' ? className.split(' ').includes(selector.slice(1)) : tag === selector)) ?? null; }
    before(node) { this.parentNode.insertBefore(node, this); }
    addEventListener(name, handler) { this.handlers[name] = handler; }
    words() { return this.all().map(({ text }) => text).filter(Boolean); }
}
globalThis.document.createElement = (tag) => new Part(tag);
globalThis.document.head = new Part('head');
globalThis.requestAnimationFrame ??= (run) => run();

const { drawMemoryRows } = await import('../runtime/renderer/components/memory-rows.js');

function page({ known = [], remember = async () => { } } = {}) {
    globalThis.window.dram = { brain: { remembers: async (lines) => lines.map((line) => known.includes(line)), remember } };
    const message = new Part('div');
    message.appendChild(Object.assign(new Part('div'), { className: 'message-meta' }));
    return message;
}
const reply = (content, more) => ({ role: 'assistant', content, ...more });

test('a proposal has its whole line beside the button, and a press adds exactly that line', async () => {
    const added = [];
    const message = page({ known: ['You like tea.'], remember: async (line) => { added.push(line); } });
    const line = `You work on ${'a long thing '.repeat(20)}<b>here</b>.`;
    await drawMemoryRows(message, reply(`Done.\n[memory] You like tea.\n[memory] ${line}`));
    assert.deepEqual(message.words(), ['For your memory', 'You like tea.', 'In your memory', 'For your memory', line, 'Add']);
    assert.deepEqual(added, [], 'nothing is added by itself');
    await message.querySelector('button').handlers.click();
    assert.deepEqual(added, [line]);
    assert.equal(message.querySelector('button'), null);

    await drawMemoryRows(message, reply(`[memory] ${line}`));
    assert.equal(message.all().filter(({ className }) => className.includes('memory-row ') || className.endsWith('memory-row')).length, 2, 'it is drawn once');
});

test('a line that could not be added keeps its button', async (t) => {
    // The message about it goes away by itself, which nobody waits for here.
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const message = page({ remember: async () => { throw new Error('Your memory is full.'); } });
    await drawMemoryRows(message, reply('[memory] You like tea.'));
    const button = message.querySelector('button');
    await button.handlers.click();
    assert.equal(button.disabled, false);
    assert.equal(message.querySelector('button'), button);
});

test('only a reply that is over proposes something', async () => {
    for (const msg of [reply('[memory] Tea.', { streaming: true }), reply('[memory] Tea.', { meta: { failed: true } }), { role: 'user', content: '[memory] Tea.' }, reply('Done.')]) {
        const message = page();
        await drawMemoryRows(message, msg);
        assert.equal(message.querySelector('.memory-rows'), null);
    }
});
