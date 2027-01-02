/**
 * Runs in Electron (test/tree-page.test.js): the real messages, tree panel and branch dialog, with a main process that
 * only writes down what it is asked. It writes what was on screen after each step.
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
<div class="chat-canvas-container" style="position: fixed; inset: 0"><div class="chat-main"><div id="panes"><div id="pane-left"><div id="message-container" class="scroll-canvas" style="height: 300px"></div></div></div>
<textarea id="message-input"></textarea></div><div id="tree-panel" class="canvas-panel changes-panel tree-panel collapsed" tabindex="-1" style="transition: none; width: 340px"></div></div>
<script type="module">
const asked = window.asked = [];
const never = () => () => { };
const engine = { id: 'one', name: 'ONE', usesFolder: true, usesDramModel: false, readsImages: true, canReview: true };
const long = 'A long answer. '.repeat(120);
const A = [['user', 'First'], ['assistant', long], ['user', 'Second <b>bold</b>'], ['assistant', long], ['user', 'Third'], ['assistant', long]].map(([role, content]) => ({ role, content }));
const B = [{ role: 'user', content: 'HISTORY\\n\\nThe user asks now:\\n\\nOther way', byDram: 'brief', asked: 'Other way' }, { role: 'assistant', content: 'Fine' }];
const chats = [{ id: 'a', title: 'Doors', engineId: 'one', folder: '/w', started: true }, { id: 'b', title: 'Other way', engineId: 'one', folder: '/w', started: true, from: { chatId: 'a', kind: 'branch', at: 1 } }];
const said = { a: A, b: B };
const turn = (words) => ({ words, images: 0, isAnswered: true });
const node = (id, title, kind, at, turns, branches = []) => ({ id, title, agentName: 'ONE', kind, at, isInCopy: false, isUnreadable: false, turns, branches });
window.dram = {
  socket: { send: (request) => asked.push(['send', request.params.message]) }, storage: { get: async () => null },
  gateway: { onEngineChanged: never, getEngines: async () => ({ engines: [{ id: 'one', isAvailable: true }] }) },
  chats: {
    list: async () => ({ chats, open: ['a'], active: 'a', engines: [engine], defaultEngineId: 'one', defaultFolder: '/w', problem: null }),
    getMessages: async (id) => said[id] ?? [], onChanged: never, setTabs: async () => { }, rename: async () => { }, saveMessages: async () => { },
    whyNoWorktree: async () => null, remove: async () => { }, onOpen: never
  },
  handover: {
    tree: async () => ({ root: node('a', 'Doors', null, null, [turn('First'), turn('Second <b>bold</b>'), turn('Third')], [node('b', 'Other way', 'branch', 1, [turn('Other way')])]), isStartGone: false }),
    build: async (id, kind, at) => { asked.push(['build', id, kind, at]); return { text: 'HISTORY of ' + at, leftOut: ['The roof'], images: [], request: said[id].filter(({ role }) => role === 'user')[at]?.content ?? '' }; },
    start: async (id, kind, engineId, options) => { asked.push(['start', id, kind, engineId, options]); chats.push({ id: 'c', title: options.request, engineId, folder: '/w', started: false, from: { chatId: id, kind, at: options.at } }); return 'c'; }
  }
};
const { elements } = await import('/modules/elements.js');
elements.messages = document.getElementById('message-container');
const { loadChats } = await import('/modules/chats.js');
const { switchTab } = await import('/modules/tabs.js');
const { openTree, initTreePanel } = await import('/components/tree-panel.js');
initTreePanel();
await loadChats();
switchTab('a');
const list = elements.messages;
const panel = document.getElementById('tree-panel');
const all = (selector, place = document) => [...place.querySelectorAll(selector)];
window.openTree_ = () => openTree('a');
window.treePress = (words) => all('.tree-words, .tree-name', panel).find((each) => each.textContent.startsWith(words)).click();
window.treeBranch = (at) => all('.tree-branch', panel)[at].click();
window.branch = (at) => all('.branch-button', list)[at].click();
window.ask = (text) => { document.querySelector('.branch-request').value = text; };
window.press = (text) => all('.dialog-choice-buttons button').find((each) => each.textContent === text).click();
const top = (each) => Math.round(each.getBoundingClientRect().top - list.getBoundingClientRect().top);
window.seen = () => ({
  messages: all('.message', list).map((each) => [each.querySelector('.message-content').textContent.slice(0, 22), top(each)]), buttons: all('.branch-button', list).length,
  told: all('.told-row pre', list).map((each) => each.textContent), found: all('.is-found .message-content', list).map((each) => each.textContent),
  tree: all('.tree-words, .tree-name', panel).map((each) => [each.textContent, Math.round(each.getBoundingClientRect().left - panel.getBoundingClientRect().left), each.getAttribute('aria-current')]), status: panel.querySelector('.agents-status')?.textContent,
  dialog: document.querySelector('.dialog-choice') ? { title: document.querySelector('.dialog-choice-title').textContent, request: document.querySelector('.branch-request').value, told: document.querySelector('.handover-text').value, focus: document.activeElement.className, status: document.querySelector('.dialog-choice .agents-status').textContent } : null,
  over: all('*', panel).filter((each) => each.getBoundingClientRect().right > panel.getBoundingClientRect().right + 1).map((each) => String(each.className)), asked: window.asked
});
window.ready = true;
</script>`;

async function start() {
  mkdirSync(path.join(root, 'start'));
  writeFileSync(path.join(root, 'start', 'index.html'), PAGE);
  serveApp(protocol, { rendererDir: path.join(runtime, 'renderer'), otherDirs: { start: path.join(root, 'start'), shared: path.join(runtime, 'shared'), resources: path.join(runtime, '../resources') }, themeCss: async () => '' });
  const window = new BrowserWindow({ show: false, width: 1100, height: 700, webPreferences: { sandbox: true, contextIsolation: true } });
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
  await step('drawn', '', ({ messages }) => messages.length === 6);
  await step('tree', 'openTree_()', ({ tree }) => tree.length === 6);
  await step('jumped', "treePress('Second')", ({ found }) => found.length === 1);
  await step('other', "treePress('Other way')", ({ messages }) => messages.length === 2);
  await step('back', "treePress('Doors')", ({ messages }) => messages.length === 6);
  await step('asking', 'branch(2)', ({ dialog }) => dialog !== null);
  await step('empty', "ask(' '); press('Open and send')", ({ dialog }) => dialog?.status !== '');
  await step('sent', "ask('In blue'); press('Open and send')", ({ asked, dialog }) => dialog === null && asked.at(-1)[0] === 'send');
  await step('fromTree', 'treeBranch(0)', ({ dialog }) => dialog !== null);
  result.problems = problems;
  end(result);
}

app.whenReady().then(start).catch((err) => end({ error: err.stack }));
