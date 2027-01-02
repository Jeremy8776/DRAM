/**
 * Runs in Electron (test/panel-walls.test.js): the real place for panels, with the real bridge and handlers, used as a
 * person would use it. It writes what was on screen after each step.
 */
import { app, BrowserWindow, ipcMain, protocol, session, shell } from 'electron';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { serveApp } from '../../runtime/main/app-protocol.js';
import { createIpcOrchestrator } from '../../runtime/main/ipc-sender.js';
import { registerPanelHandlers } from '../../runtime/main/ipc/panels.js';
import { registerYoursHandlers } from '../../runtime/main/ipc/yours.js';
import { securePages } from '../../runtime/main/page-security.js';
import { limitPanels, PanelGuests } from '../../runtime/main/panels/panel-guests.js';
import { PanelPowers } from '../../runtime/main/panels/panel-powers.js';
import { Panels } from '../../runtime/main/panels/panels.js';
import { PageQuestions } from '../../runtime/main/panels/start-panels.js';
import { UserFile } from '../../runtime/main/yours/user-file.js';
import { readLayout } from '../../runtime/shared/layout.js';
import { readShortcuts } from '../../runtime/shared/shortcuts.js';

const root = process.argv.at(-1);
const runtime = path.resolve(import.meta.dirname, '../../runtime');
app.setPath('userData', path.join(root, 'user-data'));
const privileges = { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true };
protocol.registerSchemesAsPrivileged([{ scheme: 'dram', privileges }, { scheme: 'dram-panel', privileges }]);
limitPanels(app);

const end = (result) => { writeFileSync(path.join(root, 'result.json'), JSON.stringify(result)); app.exit(0); };
setTimeout(() => end({ error: 'It took too long' }), 25_000);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** A busy computer needs longer, so nothing here waits for a fixed time. */
const until = async (isTrue, what) => {
  for (const end = Date.now() + 8000; Date.now() < end; await wait(20)) if (await isTrue()) return;
  throw new Error(`This did not happen: ${what}`);
};

const PAGE = `<!doctype html><title>DRAM</title><link rel="stylesheet" href="/styles.css"><body><button id="btn-show-chat"></button><div id="chat-view" class="active"></div>
<textarea id="message-input">Mine</textarea><input id="other">
<div class="chat-canvas-container" style="position: fixed; inset: 100px 0 0"><div class="chat-main"></div><div id="panel-resize" class="width-handle panel-resize" role="separator" tabindex="0"></div>
<div id="panel-place" class="canvas-panel changes-panel panel-place collapsed" tabindex="-1"></div></div><script type="module">
import { initWidthHandles } from '/components/width-handle.js';
import { initYours } from '/modules/yours.js';
import { initPanelPlace, reopenOwnPanel } from '/components/panel-place.js';
import { allActions, registerActions } from '/modules/actions.js';
import { elements } from '/modules/elements.js';
import { state } from '/modules/state.js';
elements.messageInput = document.getElementById('message-input');
state.sessions = [{ id: 'a', title: 'Plan', messages: [{ role: 'user', content: 'Hello' }, { role: 'note', content: 'A note' }, { role: 'assistant', content: 'Hi' }] }];
state.currentSessionId = 'a';
registerActions('test', () => [{ id: 'find', title: 'Find', group: 'Test', keys: 'Ctrl+K', run: () => document.getElementById('other').focus() }]);
await initYours();
await initPanelPlace();
initWidthHandles();
await reopenOwnPanel();
window.run = (id) => allActions().find((each) => each.id === id)?.run();
window.ids = () => allActions().map(({ id }) => id);
window.seen = () => { const place = document.getElementById('panel-place'); return { text: [...place.querySelectorAll('h2, h3, p, li, .dialog-choice-button')].map((each) => each.textContent).filter(Boolean), pages: place.querySelectorAll('webview').length, isOpen: !place.classList.contains('collapsed'), focus: document.activeElement?.id || document.activeElement?.tagName + ':' + document.activeElement?.getAttribute('aria-label') }; };
window.press = (text) => [...document.querySelectorAll('#panel-place button')].find((each) => each.textContent === text).click();
window.edge = () => { const width = (id) => Math.round(document.getElementById(id).getBoundingClientRect().width); const at = document.getElementById('panel-resize').getBoundingClientRect(); return { x: Math.round(at.x + at.width / 2), isThere: at.width > 0, panel: width('panel-place'), says: document.getElementById('panel-resize').getAttribute('aria-valuenow') }; };
window.ready = true;
</script>`;

async function start() {
  const folder = path.join(root, 'panels');
  const write = (text, powers = ['save', 'read-chat', 'write-message']) => {
    mkdirSync(path.join(folder, 'notes'), { recursive: true });
    writeFileSync(path.join(folder, 'notes', 'panel.json'), typeof powers === 'string' ? powers : JSON.stringify({ name: 'Notes', powers }));
    writeFileSync(path.join(folder, 'notes', 'index.html'), `<!doctype html><link rel="stylesheet" href="dram/theme.css"><body><input id="box" autofocus>${text}<script>window.news = 0; panel.onChat(() => { news++; });</script>`);
  };
  write('one');
  const saved = {};
  let window = null;
  const settings = { get: (key) => saved[key], set: async (key, value) => { saved[key] = value; return true; } };
  const panels = new Panels({ folder, readsFolder: true, settings, onChange: (overview) => window?.webContents.send('panels:changed', overview) });
  const questions = new PageQuestions();
  const powers = new PanelPowers({ panels, dataFolder: path.join(root, 'panel-data'), askPage: (run, ask) => questions.ask(guests.hostOf(run), ask) });
  const guests = new PanelGuests({ panels, powers, sessionFor: (partition) => session.fromPartition(partition), preload: path.join(runtime, 'preload/panel.cjs'), css: async () => '', debugLog: console.log });
  await panels.start();

  let guest = null;
  app.on('web-contents-created', (_event, contents) => { if (contents.getType() === 'webview') guest = contents; });
  const other = path.join(root, 'start');
  mkdirSync(other);
  writeFileSync(path.join(other, 'index.html'), PAGE);
  serveApp(protocol, { rendererDir: path.join(runtime, 'renderer'), otherDirs: { start: other, shared: path.join(runtime, 'shared') }, themeCss: async () => '' });
  securePages(app, shell, () => guests, () => []);
  const ipc = createIpcOrchestrator(ipcMain, console.log);
  ipc.handle('storage:get', async (_event, key) => settings.get(key));
  ipc.handle('storage:set', async (_event, key, value) => settings.set(key, value));
  const own = (name, read) => new UserFile({ file: path.join(root, `${name}.json`), readsFile: true, read, key: name, settings, onChange: (state) => window?.webContents.send('yours:changed', name, state) });
  registerYoursHandlers(ipc, { files: { shortcuts: own('shortcuts', readShortcuts), layout: own('layout', readLayout) }, open: async () => '', onFile() { }, restart() { } });
  registerPanelHandlers(ipc, { panels, guests, questions, example: path.join(runtime, 'main/panels/example'), open: async () => '', putAway: async () => undefined, onFolder() { } });
  window = new BrowserWindow({ show: false, width: 1200, height: 700, webPreferences: { sandbox: true, contextIsolation: true, webviewTag: true, preload: path.join(runtime, 'preload/index.cjs') } });
  const problems = [];
  window.webContents.on('console-message', ({ level, message }) => { if (level === 'error') problems.push(message); });
  await window.loadURL('dram://app/start/index.html');
  const page = (code) => window.webContents.executeJavaScript(code);
  await until(() => page('window.ready === true'), 'the page started').catch((err) => { throw new Error(`${err.message} ${problems.join('\n')}`); });

  const result = { ids: await page('ids()') };
  const inside = (code) => guest.executeJavaScript(code);
  const isAsked = ({ text, pages }) => pages === 0 && text.includes('Allow');
  const isClosed = ({ isOpen }) => !isOpen;
  const isShown = async ({ pages }) => pages === 1 && guest !== null && !guest.isDestroyed() && guest !== last && !guest.isLoading() && guest.getURL() !== '' && inside("document.readyState === 'complete'");
  /** The guest before this step, so that a new one is waited for. */
  let last = null;
  const step = async (name, code, isDone) => {
    if (code) await page(`${code}; 0`);
    await until(async () => isDone(result[name] = await page('seen()')), name).catch((err) => { throw new Error(`${err.message} ${JSON.stringify(result[name])}`); });
    if (isDone === isShown) last = guest;
  };

  await step('asked', "run('panel-notes')", isAsked);
  result.noPageYet = guest === null;
  await step('allowed', "press('Allow')", isShown);
  result.chat = await inside('panel.readChat()');
  await inside("panel.writeMessage('From the panel')");
  result.message = await page("document.getElementById('message-input').value");
  await page("window.dispatchEvent(new CustomEvent('dram:session:changed')); 0");
  await until(() => inside('news > 0'), 'news of the chat');
  result.news = await inside('news');

  // The keyboard: a shortcut of DRAM from inside the panel, and the way out of it.
  // The focus goes there by way of the main process. A key that is faster than that would lead out before it is in.
  const goInside = async () => {
    window.webContents.focus();
    await page("document.querySelector('webview').focus(); 0");
    await until(() => inside('document.hasFocus()'), 'the panel had the keyboard');
  };
  await goInside();
  guest.sendInputEvent({ type: 'keyDown', keyCode: 'K', modifiers: ['control'] });
  await step('shortcut', '', ({ focus }) => focus === 'other');
  await goInside();
  guest.sendInputEvent({ type: 'keyDown', keyCode: 'F6' });
  await step('left', '', ({ focus }) => focus.startsWith('BUTTON'));

  write('two', '{ "name": ');
  await panels.reload();
  await step('mistake', '', ({ text }) => text.some((each) => each.includes('mistake')));
  write('three');
  await panels.reload();
  await step('changed', '', isAsked);
  await step('bare', "press('Open without these')", isShown);
  result.bareChat = await inside("panel.readChat().catch((err) => err.message)");
  await step('askedAgain', "press('↻')", isAsked);
  await step('closed', "run('panel-notes')", isClosed);
  await step('again', "run('panel-notes')", isAsked);
  await step('allowedAgain', "press('Allow')", isShown);
  await panels.takeBack('notes');
  await step('takenBack', '', isAsked);
  await panels.remove('notes', async (place) => rmSync(place, { recursive: true }));
  await step('removed', '', isClosed);
  await panels.make(path.join(runtime, 'main/panels/example'));
  await step('example', "run('panel-my-panel')", isAsked);
  await step('exampleRuns', "press('Allow')", isShown);
  await until(() => inside("!document.getElementById('notes').disabled"), 'the example loaded its notes');
  await inside("document.getElementById('notes').value = 'Milk'; document.getElementById('notes').dispatchEvent(new Event('input')); 0");
  await until(() => inside("document.getElementById('status').textContent !== ''"), 'the example saved');
  result.exampleSaved = [await inside("document.getElementById('status').textContent"), JSON.parse(readFileSync(path.join(root, 'panel-data', 'my-panel.json'), 'utf8'))];

  // The edge between the chat and the panel, and what is there after a restart.
  const layout = () => { try { return JSON.parse(readFileSync(path.join(root, 'layout.json'), 'utf8')); } catch { return null; } };
  const mouse = (type, x, more = {}) => window.webContents.sendInputEvent({ type, x, y: 400, button: 'left', clickCount: 1, ...more });
  const edges = [await page('edge()')];
  mouse('mouseDown', edges[0].x);
  await until(() => page("document.querySelector('.panel-resize.dragging') !== null"), 'the edge was held');
  // To the left, and then back over the page of the panel.
  for (const x of [edges[0].x - 200, edges[0].x + 60, edges[0].x - 100]) mouse('mouseMove', x, { modifiers: ['leftButtonDown'] });
  await until(async () => (await page('edge()')).panel === edges[0].panel + 100, 'the panel followed the pointer');
  result.duringDrag = layout();
  mouse('mouseUp', edges[0].x - 100);
  await until(() => layout() !== null, 'the width was saved');
  edges.push(await page('edge()'));
  result.layout = layout();
  const before = guest;
  await window.loadURL('dram://app/start/index.html');
  await until(() => page('window.ready === true'), 'the page started again');
  last = before;
  await step('afterRestart', '', isShown);
  edges.push(await page('edge()'));
  await page("document.getElementById('panel-resize').dispatchEvent(new MouseEvent('dblclick')); 0");
  await until(() => !Object.hasOwn(layout(), 'panelWidth'), 'DRAM’s own width again');
  edges.push(await page('edge()'));
  await step('closedAtLast', "run('panel-my-panel')", isClosed);
  edges.push(await page('edge()'));
  result.edges = edges;
  result.open = saved['interface.openPanel'];
  result.problems = problems;
  end(result);
}
app.whenReady().then(start).catch((err) => end({ error: err.stack }));
