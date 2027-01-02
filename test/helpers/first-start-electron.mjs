/**
 * Runs in Electron (test/first-start.test.js): the real first page over an app, with a main process that only writes
 * down what it is asked. It writes what was on screen after each step.
 */
import { app, BrowserWindow, protocol } from 'electron';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { serveApp } from '../../runtime/main/app-protocol.js';

const root = process.argv.at(-1);
const runtime = path.resolve(import.meta.dirname, '../../runtime');
app.setPath('userData', path.join(root, 'user-data'));
protocol.registerSchemesAsPrivileged([{ scheme: 'dram', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);

const result = {};
const end = (result) => { writeFileSync(path.join(root, 'result.json'), JSON.stringify(result)); app.exit(0); };
setTimeout(() => end({ error: `It took too long, after: ${Object.keys(result).at(-1)}` }), 25_000);

const PAGE = `<!doctype html><title>DRAM</title><link rel="stylesheet" href="/styles.css"><body>
<div id="app"><textarea id="message-input"></textarea></div><div id="setup-screen" class="hidden"></div>
<script type="module">
const asked = window.asked = [];
const engines = window.engines = [{ id: 'one', name: 'One', isAvailable: true }, { id: 'two', name: 'Two <b>x</b>', isAvailable: true }, { id: 'three', name: 'Three', isAvailable: false }];
let current = 'three';
let folder = 'C:/Documents/DRAM';
window.fails = true;
window.dram = {
  app: { getInfo: async () => ({ isPackaged: false }) },
  storage: { get: async () => null, set: async (key, value) => { asked.push(['set', key, value]); if (key === 'settings.workspacePath') folder = value; } },
  gateway: {
    getEngines: async () => ({ engines: structuredClone(engines) }), getCurrentEngine: async () => ({ engineId: current }),
    switchEngine: async (id) => { asked.push(['switch', id]); if (window.fails) return { success: false, error: 'It has no key.' }; current = id; return { success: true }; }
  },
  chats: { list: async () => ({ chats: [], open: [], active: null, engines: [], defaultEngineId: current, defaultFolder: folder, problem: null }) },
  dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: ['D:/work'] }) },
  modelServers: { list: async () => ({ canKeepKeys: true, servers: [] }) },
  agents: { list: async () => { asked.push(['agents list']); return { known: [], offers: [], skipped: 0, source: 'none', updatedAt: null, error: null }; } },
  socket: { send: () => { }, connect: async () => { asked.push(['connect']); return { success: true }; }, getStatus: async () => ({}) }
};
const { openFirstStart } = await import('/components/first-start.js');
const { refreshEngines } = await import('/modules/chats.js');
const { state } = await import('/modules/state.js');
state.connected = true;
const screen = document.getElementById('setup-screen');
const all = (selector, place = document) => [...place.querySelectorAll(selector)];
window.openPage = (isNew) => openFirstStart(isNew);
window.press = (text) => all('button').find((each) => each.textContent === text).click();
window.choose = (id) => document.querySelector('.first-start input[value="' + id + '"]').click();
window.found = (id) => { engines.find((each) => each.id === id).isAvailable = true; return refreshEngines(); };
window.only = (id) => { for (const each of engines) each.isAvailable = each.id === id; };
window.useInAgents = (id) => { current = id; return refreshEngines(); };
window.seen = () => ({
  open: !screen.classList.contains('hidden') && getComputedStyle(screen).display !== 'none', title: screen.querySelector('h1')?.textContent,
  agents: all('.handover-kind-name', screen.querySelector('fieldset') ?? screen).map((each) => each.textContent), chosen: screen.querySelector('input:checked')?.value ?? null,
  note: screen.querySelector('.first-start > .agents-note')?.textContent, folder: screen.querySelector('.first-start-folder .agents-note')?.textContent, status: screen.querySelector('.first-start > .agents-status')?.textContent,
  buttons: all('button', screen).map((each) => each.textContent), isBehindOff: document.getElementById('app').inert, focus: document.activeElement.id || document.activeElement.className,
  dialog: document.querySelector('.dialog-overlay h3')?.textContent ?? null, isDialogOnTop: document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.closest('.dialog-overlay') !== null,
  over: all('*', screen).filter((each) => each.getBoundingClientRect().right > innerWidth + 1).length, asked: structuredClone(asked)
});
window.ready = true;
</script>`;

async function start() {
  mkdirSync(path.join(root, 'start'));
  writeFileSync(path.join(root, 'start', 'index.html'), PAGE);
  serveApp(protocol, { rendererDir: path.join(runtime, 'renderer'), otherDirs: { start: path.join(root, 'start'), shared: path.join(runtime, 'shared'), resources: path.join(runtime, '../resources') }, themeCss: async () => '' });
  const window = new BrowserWindow({ show: false, width: 700, height: 600, webPreferences: { sandbox: true, contextIsolation: true } });
  const problems = [];
  window.webContents.on('console-message', ({ level, message }) => { if (level === 'error') problems.push(message); });
  await window.loadURL('dram://app/start/index.html');
  const page = (code) => window.webContents.executeJavaScript(code).catch((err) => { throw new Error(`${err.message}\n${code}\n${problems.join('\n')}`); });
  const step = async (name, code, isDone) => {
    if (code) await page(`${code}; 0`);
    for (const stop = Date.now() + 8000; Date.now() < stop; await new Promise((resolve) => setTimeout(resolve, 20))) {
      if (name !== 'page') result[name] = await page('seen()');
      if (name === 'page' ? await page('window.ready === true') : isDone(result[name])) return;
    }
    throw new Error(`This did not happen: ${name} ${JSON.stringify(result[name])}\n${problems.join('\n')}`);
  };
  await step('page');
  await step('opened', 'openPage(true)', ({ agents }) => agents.length === 2);
  await step('unchosen', "press('Start')", ({ status }) => status !== '');
  await step('added', "found('three')", ({ agents }) => agents.length === 3);
  await step('agents', "press('Find more agents...')", ({ dialog }) => dialog === 'Agents');
  await step('usedThere', "useInAgents('two'); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))", ({ chosen, dialog }) => chosen === 'two' && dialog === null);
  await step('folder', "press('Choose another...')", ({ folder }) => folder === 'D:/work');
  await step('failed', "choose('one'); press('Start')", ({ status }) => /did not start/.test(status));
  await step('started', "fails = false; press('Start')", ({ open }) => !open);
  await step('again', 'openPage(false)', ({ chosen }) => chosen !== null);
  await step('closed', "press('Close')", ({ open }) => !open);
  await step('onlyOne', "only('two'); openPage(true)", ({ agents }) => agents.length === 1);
  await step('later', "press('Set up later')", ({ open }) => !open);
  await step('none', "only(''); openPage(true)", ({ note }) => /found no agent/.test(note));
  result.problems = problems;
  end(result);
}

app.whenReady().then(start).catch((err) => end({ error: err.stack }));
