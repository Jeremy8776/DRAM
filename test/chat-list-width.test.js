/** The width of the list of chats: by mouse, by key, and after a restart. */
import './helpers/fake-page.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';

const { DEFAULT_WIDTH, MAX_WIDTH, MIN_WIDTH, fitWidth, initChatListWidth, widthAfterKey } = await import('../runtime/renderer/components/chat-list-width.js');

async function open(saved) {
    const listeners = new Map();
    const shown = {};
    const writes = [];
    const handle = {
        classList: { add() { }, remove() { } }, focus() { }, setPointerCapture() { },
        setAttribute: (name, value) => { shown[name] = value; },
        addEventListener: (name, listener) => listeners.set(name, listener), removeEventListener: (name) => listeners.delete(name)
    };
    const list = { getBoundingClientRect: () => ({ width: parseInt(shown.width, 10) }) };
    document.getElementById = (id) => ({ 'chat-list': list, 'chat-list-resize': handle })[id];
    document.documentElement = { style: { setProperty: (name, value) => { assert.equal(name, '--chat-list-width'); shown.width = value; } } };
    window.dram = { storage: { get: async () => saved, set: async (key, value) => { writes.push([key, value]); } } };
    await initChatListWidth();
    const send = (name, event = {}) => listeners.get(name)?.({ button: 0, preventDefault() { }, ...event });
    return { shown, writes, send };
}

test('a width stays between its limits, and a broken one gives the normal width', () => {
    assert.deepEqual([fitWidth(300.4), fitWidth(1), fitWidth(9999)], [300, MIN_WIDTH, MAX_WIDTH]);
    for (const broken of [undefined, null, 'wide', NaN]) assert.equal(fitWidth(broken), DEFAULT_WIDTH);
    assert.equal(widthAfterKey('ArrowLeft', MIN_WIDTH), MIN_WIDTH);
    assert.equal(widthAfterKey('Tab', 200), null);
});

test('a drag moves the border with the pointer, and is saved once, at its end', async () => {
    const { shown, writes, send } = await open(undefined);
    assert.equal(shown.width, '232px');
    send('pointerdown', { clientX: 290 });
    send('pointermove', { clientX: 320 });
    send('pointermove', { clientX: 350 });
    assert.deepEqual([shown.width, shown['aria-valuenow'], writes], ['292px', '292', []]);
    send('lostpointercapture');
    assert.deepEqual(writes, [['interface.chatListWidth', 292]]);
    send('pointermove', { clientX: 400 });
    assert.equal(shown.width, '292px');
});

test('a press without a move saves nothing', async () => {
    const { writes, send } = await open(300);
    send('pointerdown', { clientX: 300 });
    send('lostpointercapture');
    assert.deepEqual(writes, []);
});

test('the saved width comes back, keys change it, and a double click resets it', async () => {
    const { shown, writes, send } = await open(300);
    assert.equal(shown.width, '300px');
    send('keydown', { key: 'ArrowRight' });
    assert.equal(shown.width, '316px');
    send('dblclick');
    assert.equal(shown.width, '232px');
    assert.deepEqual(writes.map(([, width]) => width), [316, 232]);
});
