/** Where the window opens, and that DRAM keeps where the user left it. */
import assert from 'node:assert/strict';
import { register } from 'node:module';
import test from 'node:test';

import { OWN_SIZE, placeWindow } from '../runtime/main/window-place.js';

const FIRST = { x: 0, y: 0, width: 2560, height: 1368 };
const LEFT = { x: -1080, y: 0, width: 1080, height: 1920 };
const SCREENS = [FIRST, LEFT];

test('the first time it has its own size in the middle, and a small screen gets a smaller one', () => {
    for (const nothing of [undefined, null, 'x', {}, { x: 0, y: 0, width: 10, height: 10 }, { x: NaN, y: 0, width: 900, height: 700 }]) {
        assert.deepEqual(placeWindow(nothing, SCREENS), { bounds: { width: 1480, height: 811 }, isMaximized: false });
    }
    assert.deepEqual(placeWindow(null, [{ x: 0, y: 0, width: 1280, height: 1000 }]).bounds, { width: 1152, height: 811 });
});

test('it opens where the user left it, on any screen', () => {
    for (const bounds of [{ x: 494, y: 197, width: 1200, height: 700 }, { x: -1000, y: 900, width: 900, height: 800 }, { x: 1280, y: 0, width: 1280, height: 1368 }]) {
        for (const isMaximized of [false, true]) assert.deepEqual(placeWindow({ ...bounds, isMaximized }, SCREENS), { bounds, isMaximized });
    }
});

test('a window that nobody could reach comes back to the first screen', () => {
    const size = { width: 900, height: 700 };
    for (const at of [{ x: -1000, y: 100 }, { x: 2500, y: 100 }, { x: 100, y: 1360 }, { x: 100, y: -300 }]) {
        assert.deepEqual(placeWindow({ ...at, ...size, isMaximized: false }, [FIRST]).bounds, size, JSON.stringify(at));
    }
    assert.deepEqual(placeWindow({ x: 9000, y: 0, width: 3800, height: 2000, isMaximized: false }, [FIRST]).bounds, { width: 2560, height: 1368 }, 'not larger than the screen');
});

test('a maximised window that an older DRAM kept as a large one is maximised again', () => {
    assert.deepEqual(placeWindow({ x: -8, y: -8, width: 2576, height: 1384 }, SCREENS), { bounds: OWN_SIZE, isMaximized: true });
});

test('the place is kept on close and on quit, with the size under a maximised window', async () => {
    const made = [];
    globalThis.fakeElectron = {
        screen: { getPrimaryDisplay: () => ({ id: 1, workArea: FIRST }), getAllDisplays: () => [{ id: 2, workArea: LEFT }, { id: 1, workArea: FIRST }] },
        BrowserWindow: class {
            webContents = { on() { } };
            handlers = {};
            isMax = false;
            constructor(options) { this.options = options; made.push(this); }
            on(name, run) { this.handlers[name] = run; }
            maximize() { this.isMax = true; this.handlers.maximize(); }
            isMinimized() { return this.isMin === true; }
            isMaximized() { return this.isMax; }
            getNormalBounds() { return { x: 5, y: 6, width: 1000, height: 600 }; }
            isDestroyed() { return false; }
            show() { }
            focus() { }
            async loadURL() { }
        }
    };
    const source = `data:text/javascript,${encodeURIComponent('export const { BrowserWindow, screen } = globalThis.fakeElectron; export const app = {};')}`;
    register(`data:text/javascript,${encodeURIComponent(`export const resolve = (name, context, next) => (name === 'electron' ? { url: ${JSON.stringify(source)}, shortCircuit: true } : next(name, context));`)}`);
    const { WindowManager } = await import('../runtime/main/window-manager.js');

    const saved = {};
    const storage = { get: async (key) => saved[key], set: async (key, value) => { await new Promise((resolve) => setTimeout(resolve, 20)); saved[key] = value; return true; } };
    const manager = new WindowManager(storage);
    await manager.createMainWindow();
    assert.deepEqual([made[0].options.width, made[0].options.height, made[0].options.x, made[0].isMax], [1480, 811, undefined, false]);

    made[0].maximize();
    made[0].handlers.close();
    made[0].handlers.closed();
    assert.deepEqual(saved, {}, 'it is still being written');
    await manager.keepPlace();
    const place = { x: 5, y: 6, width: 1000, height: 600 };
    assert.deepEqual(saved, { 'window.bounds': { ...place, isMaximized: true } });

    await manager.createMainWindow();
    const { x, y, width, height } = made[1].options;
    assert.deepEqual([{ x, y, width, height }, made[1].isMax], [place, true]);
    Object.assign(made[1], { isMax: false, isMin: true });
    await manager.keepPlace();
    assert.equal(saved['window.bounds'].isMaximized, true, 'it was minimised from there');
    made[1].isMin = false;
    await manager.keepPlace();
    assert.equal(saved['window.bounds'].isMaximized, false, 'a quit keeps it too, while the window is open');
});
