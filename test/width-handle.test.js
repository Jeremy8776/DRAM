/** The width of the list of chats and of a panel: by mouse, by key, and in the user's layout. */
import { Node } from './helpers/fake-page.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';

const { fitWidth, initWidthHandles, setUpHandle, widthAfterKey } = await import('../runtime/renderer/components/width-handle.js');
const { initYours, keepLayout, layoutNow } = await import('../runtime/renderer/modules/yours.js');
const { CHAT_LIST_WIDTH, NORMAL_LAYOUT, readLayout } = await import('../runtime/shared/layout.js');
const { moveChatList } = await import('../runtime/main/yours/move-chat-list.js');

const limits = { min: 180, max: 480 };

function fakeHandle() {
    const listeners = new Map();
    const shown = {};
    return {
        shown,
        send: (name, event = {}) => listeners.get(name)?.({ button: 0, preventDefault() { }, ...event }),
        element: {
            classList: { add() { }, remove() { } }, focus() { }, setPointerCapture() { },
            setAttribute: (name, value) => { shown[name] = value; },
            addEventListener: (name, listener) => listeners.set(name, listener), removeEventListener: (name) => listeners.delete(name)
        }
    };
}

function open({ side = 1, width = 300 } = {}) {
    const { element: handle, shown, send } = fakeHandle();
    const at = { width, seen: [], kept: [] };
    setUpHandle({
        handle, side, limits, box: () => ({ getBoundingClientRect: () => ({ width: at.width ?? 250 }) }), width: () => at.width,
        show: (next) => { at.width = next; at.seen.push(next); }, keep: (next) => { at.width = next; at.kept.push(next); }
    });
    return Object.assign(at, { shown, send });
}

test('a width stays between its limits, and the keys move the edge, not the number', () => {
    assert.deepEqual([fitWidth(300.4, limits), fitWidth(1, limits), fitWidth(9999, limits)], [300, 180, 480]);
    assert.deepEqual([widthAfterKey('ArrowLeft', 300, limits, 1), widthAfterKey('ArrowLeft', 300, limits, -1)], [284, 316]);
    assert.deepEqual(['ArrowLeft', 'Home', 'End', 'Tab'].map((key) => widthAfterKey(key, 180, limits, 1)), [180, 180, 480, null]);
});

test('a drag moves the edge with the pointer, and is kept once, at its end', () => {
    const left = open({ width: 232 });
    left.send('pointerdown', { clientX: 290 });
    left.send('pointermove', { clientX: 320 });
    left.send('pointermove', { clientX: 350 });
    assert.deepEqual([left.seen, left.kept, left.shown['aria-valuenow']], [[262, 292], [], '292']);
    left.send('lostpointercapture');
    left.send('pointermove', { clientX: 400 });
    assert.deepEqual([left.seen.length, left.kept], [2, [292]]);

    const right = open({ side: -1, width: 300 });
    right.send('pointerdown', { clientX: 900 });
    right.send('pointermove', { clientX: 850 });
    right.send('lostpointercapture');
    assert.deepEqual(right.kept, [350], 'a box on the right gets wider to the left');
});

test('a press without a move keeps nothing, and a double click gives DRAM’s own width', () => {
    const at = open();
    at.send('pointerdown', { clientX: 300 });
    at.send('lostpointercapture');
    assert.deepEqual(at.kept, []);
    at.send('dblclick');
    assert.deepEqual(at.kept, [null]);
    at.send('keydown', { key: 'ArrowRight' });
    assert.deepEqual(at.kept, [null, 266], 'from what is on screen, when nobody chose a width');
});

/** The page with a main process whose answers the test gives. */
async function openPage(layout, more = {}) {
    const style = {};
    const events = new Map();
    const saves = [];
    let tell;
    const handle = fakeHandle();
    Object.assign(document, {
        documentElement: { style: { setProperty: (name, value) => { style[name] = value; } }, classList: { toggle: (name, isOn) => { style[name] = isOn; } } },
        getElementById: (id) => ({ 'chat-list-resize': handle.element, 'chat-list': { getBoundingClientRect: () => ({ width: 232 }) }, 'dram-toast-stack': new Node() })[id] ?? null,
        addEventListener: (name, run) => events.set(name, run), dispatchEvent: () => true, head: new Node()
    });
    const state = (value, mistake = null) => ({ file: 'layout.json', value: readLayout(value), mistake, readsFile: true, ...more });
    window.dram = {
        yours: {
            onChanged: (run) => { tell = run; }, get: async () => ({ shortcuts: { ...state({}), value: {} }, layout: state(layout) }),
            save: (...args) => new Promise((resolve, reject) => saves.push({ args, resolve, reject }))
        }
    };
    await initYours();
    initWidthHandles();
    return { style, saves, handle, tell: (value, mistake) => tell('layout', state(value, mistake)) };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));

test('the layout gives the widths, and a key writes the new one', async () => {
    const { style, saves, handle } = await openPage({ chatListWidth: 300 });
    assert.deepEqual([style['--chat-list-width'], style['own-panel-width'], handle.shown['aria-valuenow'], handle.shown['aria-valuemax']], ['300px', false, '300', String(CHAT_LIST_WIDTH.max)]);
    handle.send('keydown', { key: 'ArrowRight' });
    assert.deepEqual([style['--chat-list-width'], saves[0].args], ['316px', ['layout', { chatListWidth: 316 }, []]]);
    handle.send('dblclick');
    assert.equal(saves.length, 1, 'one at a time');
    saves[0].resolve();
    await settle();
    assert.deepEqual(saves[1].args, ['layout', {}, ['chatListWidth']]);
    saves[1].resolve();
    await settle();
    assert.equal(layoutNow().chatListWidth, NORMAL_LAYOUT.chatListWidth);
});

test('older news does not take back what the user does now', async () => {
    const { style, saves, tell } = await openPage({});
    void keepLayout('panelWidth', 500);
    void keepLayout('panelWidth', 600);
    tell({ panelWidth: 500 });
    assert.deepEqual([style['--panel-width'], style['own-panel-width']], ['600px', true]);
    saves[0].resolve();
    await settle();
    assert.deepEqual(saves[1].args[1], { panelWidth: 600 });
    saves[1].resolve();
    await settle();
    tell({ panelWidth: 700 });
    assert.equal(style['--panel-width'], '700px', 'the file counts again');
});

test('what cannot be saved holds until the file is right', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { saves, tell } = await openPage({});
    const done = keepLayout('chatList', false);
    saves[0].reject(new Error('layout.json has a mistake.'));
    await done;
    tell({}, 'It is not correct JSON');
    assert.equal(layoutNow().chatList, false);
    tell({});
    assert.equal(layoutNow().chatList, true);
});

test('safe mode changes the screen and writes nothing', async () => {
    const { style, saves } = await openPage({}, { readsFile: false });
    await keepLayout('chatListWidth', 400);
    assert.deepEqual([style['--chat-list-width'], saves], ['400px', []]);
});

test('the old choices about the list move to the layout once', async () => {
    const move = async (old, file = {}, more = {}) => {
        const saves = [];
        const gone = [];
        const settings = { get: (key) => old[key.split('.')[1]], delete: async (key) => { gone.push(key.split('.')[1]); } };
        await moveChatList({ state: () => ({ value: readLayout(file), readsFile: true, mistake: null, ...more }), save: async (part) => { saves.push(part); } }, settings);
        return [saves, gone.length];
    };
    assert.deepEqual(await move({}), [[], 0]);
    assert.deepEqual(await move({ chatListFolded: true, chatListWidth: 300 }), [[{ chatList: false, chatListWidth: 300 }], 2]);
    assert.deepEqual(await move({ chatListFolded: false, chatListWidth: 232 }), [[], 2], 'DRAM’s own values make no file');
    assert.deepEqual(await move({ chatListWidth: 300 }, { chatListWidth: 200 }), [[], 2], 'the file is newer');
    assert.deepEqual(await move({ chatListFolded: true }, {}, { mistake: 'x' }), [[], 0]);
    assert.deepEqual(await move({ chatListFolded: true }, {}, { readsFile: false }), [[], 0]);
});
