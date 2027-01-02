/**
 * Runs in Electron (test/canvas-notes.test.js): the real canvas with a page and with code in it, and a user who points
 * at a place with the mouse and with the keyboard. It writes what was on screen after each step.
 */
import { app, BrowserWindow, ipcMain, protocol } from 'electron';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { serveApp } from '../../runtime/main/app-protocol.js';
import { createIpcOrchestrator } from '../../runtime/main/ipc-sender.js';
import { registerYoursHandlers } from '../../runtime/main/ipc/yours.js';
import { UserFile } from '../../runtime/main/yours/user-file.js';
import { readLayout } from '../../runtime/shared/layout.js';
import { readShortcuts } from '../../runtime/shared/shortcuts.js';

const root = process.argv.at(-1);
const runtime = path.resolve(import.meta.dirname, '../../runtime');
app.setPath('userData', path.join(root, 'user-data'));
protocol.registerSchemesAsPrivileged([{ scheme: 'dram', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);

const result = {};
const KEYS = { ArrowDown: 40, ArrowRight: 39, Enter: 13, Escape: 27 };
const end = (result) => { writeFileSync(path.join(root, 'result.json'), JSON.stringify(result)); app.exit(0); };
setTimeout(() => end({ error: `It took too long, after: ${Object.keys(result).at(-1)}` }), 25_000);
const until = async (isTrue, what) => {
  for (const stop = Date.now() + 8000; Date.now() < stop; await new Promise((resolve) => setTimeout(resolve, 20))) if (await isTrue()) return;
  throw new Error(`This did not happen: ${what}`);
};

const PAGE = `<!doctype html><title>DRAM</title><link rel="stylesheet" href="/styles.css"><body><textarea id="message-input"></textarea>
<div class="chat-canvas-container" id="place" style="position: fixed; inset: 60px 0 0"><div class="chat-main"></div></div><script type="module">
const whole = new DOMParser().parseFromString(await (await fetch('/index.html')).text(), 'text/html');
document.getElementById('place').append(...['canvas-resize', 'canvas-panel'].map((id) => document.adoptNode(whole.getElementById(id))));
const { elements } = await import('/modules/elements.js');
elements.messageInput = document.getElementById('message-input');
const canvas = await import('/modules/canvas.js');
const { allActions, isReady } = await import('/modules/actions.js');
await (await import('/modules/yours.js')).initYours();
(await import('/components/width-handle.js')).initWidthHandles();
canvas.initCanvas();
window.edge = () => { const at = document.getElementById('canvas-resize').getBoundingClientRect(); return { x: Math.round(at.x + at.width / 2), panel: Math.round(document.getElementById('canvas-panel').getBoundingClientRect().width) }; };
window.show = (content, options) => canvas.pushToCanvas(content, options);
window.comment = () => allActions().find(({ id }) => id === 'canvas-comment').run();
window.seen = () => ({
  canComment: isReady(allActions().find(({ id }) => id === 'canvas-comment')), isPicking: document.getElementById('btn-canvas-comment').getAttribute('aria-pressed') === 'true',
  note: document.querySelector('.canvas-note-spot')?.textContent ?? null, hasForm: document.querySelector('#canvas-note form') !== null, focus: document.activeElement?.tagName,
  message: document.getElementById('message-input').value
});
window.send = (text) => { document.querySelector('#canvas-note textarea').value = text; document.querySelector('#canvas-note form').requestSubmit(); };
window.ready = true;
</script>`;
const SHOP = `<!doctype html><html lang="en"><head><title>Shop</title><script>window.presses = 0; addEventListener('click', () => { presses++; }, true); addEventListener('pointerdown', () => { presses++; }, true);</script></head>
<body style="margin:0"><main><h1 id="top" style="height:40px;margin:0">Tea</h1><button class="buy big now" style="display:block;width:200px;height:60px" onclick="presses++">Buy
 now</button><button disabled style="display:block;width:200px;height:60px">Sold out</button></main></body></html>`;

async function start() {
  mkdirSync(path.join(root, 'start'));
  writeFileSync(path.join(root, 'start', 'index.html'), PAGE);
  serveApp(protocol, { rendererDir: path.join(runtime, 'renderer'), otherDirs: { start: path.join(root, 'start'), shared: path.join(runtime, 'shared'), resources: path.join(runtime, '../resources') }, themeCss: async () => '' });
  const ipc = createIpcOrchestrator(ipcMain, console.log);
  const own = (name, read) => new UserFile({ file: path.join(root, `${name}.json`), readsFile: true, read, key: name, settings: { get: () => undefined, set: async () => true }, onChange: () => { } });
  registerYoursHandlers(ipc, { files: { shortcuts: own('shortcuts', readShortcuts), layout: own('layout', readLayout) }, open: async () => '', onFile() { }, restart() { } });
  const window = new BrowserWindow({ show: false, width: 1300, height: 800, webPreferences: { sandbox: true, contextIsolation: true, preload: path.join(runtime, 'preload/index.cjs') } });
  const problems = [];
  window.webContents.on('console-message', ({ level, message }) => { if (level === 'error') problems.push(message); });
  await window.loadURL('dram://app/start/index.html');
  const page = (code) => window.webContents.executeJavaScript(code);
  await until(() => page('window.ready === true'), 'the page started').catch((err) => { throw new Error(`${err.message}\n${problems.join('\n')}`); });
  // A page that is replaced while it is asked never answers.
  const inside = (code) => Promise.race([window.webContents.mainFrame.frames[0].executeJavaScript(code), new Promise((_done, fail) => setTimeout(() => fail(new Error(`The canvas did not answer: ${code}`)), 1000))]);
  result.start = await page('seen()');
  const step = async (name, code, isDone) => {
    if (code) await page(`${code}; 0`);
    await until(async () => isDone(result[name] = await page('seen()')), name).catch((err) => { throw new Error(`${err.message} ${JSON.stringify(result[name])}\n${problems.join('\n')}`); });
  };
  // The page in the canvas has a process of its own, which `sendInputEvent` does not reach. A new page is a new target.
  const { debugger: tools } = window.webContents;
  let canvas = null;
  tools.on('message', (_event, name, { sessionId, targetInfo }) => { if (name === 'Target.attachedToTarget' && targetInfo.type === 'iframe') canvas = sessionId; });
  tools.attach();
  await tools.sendCommand('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
  /** A window that is not shown can answer late, and the steps wait for what happens in the page. */
  const input = (name, event) => { void tools.sendCommand(name, event, canvas).catch((err) => problems.push(err.message)); };
  const key = (name) => { for (const type of ['rawKeyDown', 'keyUp']) input('Input.dispatchKeyEvent', { type, key: name, code: name, windowsVirtualKeyCode: KEYS[name] }); };
  /** What is in the canvas hears that the user picks a moment after the button is pressed. */
  const isPicking = () => until(() => inside("document.documentElement.style.cursor === 'crosshair'"), 'the page knows that the user picks');
  const press = async (selector) => {
    const [x, y] = await inside(`(() => { const box = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return [box.left + 20, box.top + box.height / 2]; })()`);
    const at = { x: Math.round(x), y: Math.round(y) };
    input('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at });
    for (const type of ['mousePressed', 'mouseReleased']) input('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
  };
  const isForm = ({ hasForm }) => hasForm;
  const isShown = (selector) => until(() => inside(`document.readyState === 'complete' && document.querySelector(${JSON.stringify(selector)}) !== null`).catch(() => false), `${selector} is in the canvas`);

  await page(`show(${JSON.stringify(SHOP)}, { type: 'html' }); 0`);
  await isShown('.buy');
  await inside("parent.postMessage({ type: 'dram:spot', tag: 'b', path: 'b', text: 'forged' }, '*'); 0");
  await step('ready', '', ({ canComment }) => canComment);
  result.room = await page("(() => { const panel = document.getElementById('canvas-panel'); panel.style.cssText = 'width: 420px; transition: none'; const box = panel.getBoundingClientRect(); return { panel: Math.round(box.width), over: [...panel.querySelectorAll('.canvas-panel-header *')].filter((each) => each.getBoundingClientRect().right > box.right + 1 || each.getBoundingClientRect().left < box.left - 1).map(({ id, className }) => id || String(className)), overlap: (() => { const [title, controls] = ['.canvas-view-toggle', '.canvas-panel-controls'].map((each) => document.querySelector(each).getBoundingClientRect()); return title.right > controls.left + 1 && title.bottom > controls.top + 1; })() }; })()");
  await step('picking', 'comment()', (seen) => seen.isPicking);
  await isPicking();
  await press('.buy');
  await step('picked', '', isForm);
  result.presses = await inside('presses');
  result.mark = await inside("(({ pointerEvents, borderTopColor, width, height }) => [pointerEvents, borderTopColor, width, height])(getComputedStyle(document.documentElement.lastElementChild))");
  result.accent = await page("(() => { const box = document.createElement('i'); box.style.color = 'var(--accent)'; document.body.append(box); const { color } = getComputedStyle(box); box.remove(); return color; })()");
  await step('sent', "send('  Make it green. ')", ({ hasForm }) => !hasForm);
  await until(() => inside('document.documentElement.lastElementChild === document.body'), 'the mark went away');
  await press('.buy');
  await until(() => inside('presses === 3'), 'the page gets presses again');

  await page("document.getElementById('message-input').value = ''; comment(); 0");
  await isPicking();
  await press('button[disabled]');
  await step('disabled', '', isForm);
  await page("document.querySelector('#canvas-note .no').click(); comment(); 0");
  await isPicking();
  // The page was given the focus, so the keys go there: the first thing in it, what is in that, and the one after it.
  window.webContents.focus();
  for (const name of ['ArrowDown', 'ArrowRight', 'ArrowDown', 'Enter']) key(name);
  await step('keys', '', isForm);
  await page("document.querySelector('#canvas-note .no').click(); comment(); 0");
  await isPicking();
  key('Escape');
  await step('stopped', '', (seen) => !seen.isPicking && seen.note === null);

  await page(`show('let a = 1;\\n  <b>two</b>\\n', { type: 'code', language: 'javascript' }); 0`);
  await isShown('[data-dram-line="2"]');
  await page('comment(); 0');
  await isPicking();
  await press('[data-dram-line="2"] .lc');
  await step('line', '', isForm);
  await step('lineSent', "send('Use one.')", ({ hasForm }) => !hasForm);

  // The edge of the canvas. Over the page in it, the pointer stays with the edge.
  const file = path.join(root, 'layout.json');
  const mouse = (type, x, more = {}) => window.webContents.sendInputEvent({ type, x, y: 400, button: 'left', clickCount: 1, ...more });
  await page("document.getElementById('canvas-panel').style.cssText = ''; 0");
  const { x, panel } = await page('edge()');
  mouse('mouseDown', x);
  await until(() => page("document.querySelector('.canvas-resize.dragging') !== null"), 'the edge was held');
  for (const to of [x - 200, x + 100, x - 60]) mouse('mouseMove', to, { modifiers: ['leftButtonDown'] });
  await until(async () => (await page('edge()')).panel === panel + 60, 'the canvas followed the pointer');
  mouse('mouseUp', x - 60);
  await until(() => existsSync(file), 'the width was saved');
  result.width = [JSON.parse(readFileSync(file, 'utf8')), panel];
  await page('location.reload(); 0');
  await until(() => page("window.ready === true && (show('let a;', { type: 'code', language: 'javascript' }), true)").catch(() => false), 'the page started again');
  await until(async () => (await page('edge()')).panel === panel + 60, 'the canvas has the same width again');
  end(result);
}
app.whenReady().then(start).catch((err) => end({ error: err.stack }));
