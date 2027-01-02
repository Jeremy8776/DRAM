/**
 * Runs in Electron (test/brain-page.test.js): the real page for what every agent gets, and the real row below a reply,
 * with the real bridge, handlers and files. It writes what was on screen after each step.
 */
import { app, BrowserWindow, ipcMain, protocol } from 'electron';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { serveApp } from '../../runtime/main/app-protocol.js';
import { AgentKeys } from '../../runtime/main/brain/agent-keys.js';
import { Memory } from '../../runtime/main/brain/memory.js';
import { Rules } from '../../runtime/main/brain/rules.js';
import { Skills } from '../../runtime/main/brain/skills.js';
import { createIpcOrchestrator } from '../../runtime/main/ipc-sender.js';
import { registerBrainHandlers } from '../../runtime/main/ipc/brain.js';
import { registerKeyHandlers } from '../../runtime/main/ipc/keys.js';

const root = process.argv.at(-1);
const runtime = path.resolve(import.meta.dirname, '../../runtime');
app.setPath('userData', path.join(root, 'user-data'));
protocol.registerSchemesAsPrivileged([{ scheme: 'dram', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);

const end = (result) => { writeFileSync(path.join(root, 'result.json'), JSON.stringify(result)); app.exit(0); };
setTimeout(() => end({ error: 'It took too long' }), 25_000);
const until = async (isTrue, what) => {
  for (const stop = Date.now() + 8000; Date.now() < stop; await new Promise((resolve) => setTimeout(resolve, 20))) if (await isTrue()) return;
  throw new Error(`This did not happen: ${what}`);
};

const PAGE = `<!doctype html><title>DRAM</title><link rel="stylesheet" href="/styles.css"><body><div id="sidebar"></div><div id="chat-view" class="view active"><div id="message-container"></div></div>
<div id="settings-view" class="view settings-view"></div><script type="module">
import { renderSidebar } from '/components/sidebar.js';
import { renderSettingsPage } from '/components/settings.js';
document.getElementById('sidebar').innerHTML = renderSidebar();
document.getElementById('settings-view').innerHTML = renderSettingsPage();
const { refreshElements } = await import('/modules/elements.js');
refreshElements();
const { state } = await import('/modules/state.js');
const { addMessageTo } = await import('/modules/renderer.js');
const { setupSettingsListeners } = await import('/modules/listeners/settings-listeners.js');
state.sessions = [{ id: 'a', title: 'Plan', messages: [] }];
state.currentSessionId = 'a';
setupSettingsListeners((target, event, run) => target?.addEventListener(event, run));
addMessageTo('a', 'assistant', 'It is done.\\n\\n[memory] You write dates as dd/mm/yyyy.\\n\\n\`\`\`\`skill\\n---\\nname: write-notes\\ndescription: Writes release notes.\\n---\\n1. Look at <b>the log</b>.\\n\`\`\`\`');
const shown = (selector) => [...document.querySelectorAll(selector)].filter((each) => each.offsetParent);
window.seen = () => ({
  keys: [...document.querySelectorAll('#key-list li')].map((each) => each.innerText.split('\\n').map((text) => text.trim()).filter(Boolean)), typed: [...document.querySelectorAll('input[type=password]')].map(({ value }) => value).join(''),
  page: shown('.settings-tab-content').map(({ id }) => id), title: document.getElementById('dashboard-title').textContent,
  marked: [...document.querySelectorAll('.nav-item.active')].map(({ id }) => id), heads: shown('.settings-tab-content h2').map((each) => each.textContent),
  memory: document.getElementById('memory-state').textContent, reply: document.querySelector('.message-content').textContent.trim(), rows: [...document.querySelectorAll('.memory-rows .memory-row')].map((each) => each.innerText.split('\\n').map((text) => text.trim()).filter(Boolean)),
  skill: document.querySelector('.skill-row')?.innerText.split('\\n').map((text) => text.trim()).filter(Boolean),
  dialog: document.querySelector('[role=dialog]')?.getAttribute('aria-label') ?? null, twice: [...document.querySelectorAll('[id]')].map(({ id }) => id).filter((id, i, all) => all.indexOf(id) !== i)
});
window.ready = true;
</script>`;

async function start() {
  const saved = {};
  const settings = { get: (key) => saved[key], set: async (key, value) => { saved[key] = value; return true; } };
  const folder = path.join(root, '.dram');
  const memory = new Memory(path.join(folder, 'MEMORY.md'), settings);
  const opened = [];
  mkdirSync(path.join(root, 'start'));
  writeFileSync(path.join(root, 'start', 'index.html'), PAGE);
  serveApp(protocol, { rendererDir: path.join(runtime, 'renderer'), otherDirs: { start: path.join(root, 'start'), shared: path.join(runtime, 'shared') }, themeCss: async () => '' });
  const ipc = createIpcOrchestrator(ipcMain, console.log);
  ipc.handle('storage:get', async (_event, key) => settings.get(key));
  registerBrainHandlers(ipc, {
    rules: new Rules(path.join(folder, 'AGENTS.md')), skills: new Skills({ places: [{ id: 'dram', folder: path.join(folder, 'skills') }], settings }), memory,
    without: () => [], open: async (file) => { opened.push(path.relative(root, file).replaceAll(path.sep, '/')); return ''; }
  });
  const values = {};
  const secrets = { get: (name) => values[name] ?? null, names: () => Object.keys(values), canKeep: () => true, set: async (name, value) => { values[name] = value; return true; }, replace: async () => true, forget: async (name) => delete values[name] };
  const agentKeys = new AgentKeys({ stateManager: settings, secrets, engines: () => [{ id: 'one', name: 'One', isRunning: false }], ask: async () => 'give' });
  registerKeyHandlers(ipc, {
    secrets, agentKeys, servers: { describe: async () => ({ usedSecrets: {} }) }, agents: () => [{ id: 'one', name: 'One' }], others: () => ['Gate'], restart: async () => {}
  });
  const window = new BrowserWindow({ show: false, width: 1200, height: 800, webPreferences: { sandbox: true, contextIsolation: true, preload: path.join(runtime, 'preload/index.cjs') } });
  const problems = [];
  window.webContents.on('console-message', ({ level, message }) => { if (level === 'error') problems.push(message); });
  await window.loadURL('dram://app/start/index.html');
  const page = (code) => window.webContents.executeJavaScript(code);
  const press = (selector) => page(`document.querySelector(${JSON.stringify(selector)}).click(); 0`);
  await until(() => page('window.ready === true'), 'the page started').catch((err) => { throw new Error(`${err.message}\n${problems.join('\n')}`); });

  const result = {};
  const step = async (name, isDone) => {
    await until(async () => isDone(result[name] = await page('seen()')), name).catch((err) => { throw new Error(`${err.message} ${JSON.stringify(result[name])}\n${problems.join('\n')}`); });
  };
  await step('proposed', ({ rows }) => rows[0]?.includes('Add'));
  result.nothingYet = !existsSync(memory.file);
  await press('.memory-row button');
  await step('added', ({ rows }) => rows[0].includes('In your memory'));
  result.file = readFileSync(memory.file, 'utf8');

  await press('.skill-row button');
  await step('reading', ({ skill }) => skill.includes('Save this skill'));
  const skillFile = path.join(folder, 'skills', 'write-notes', 'SKILL.md');
  result.noSkillYet = !existsSync(skillFile);
  await press('.skill-row-end button');
  await step('saved', ({ skill }) => skill.includes('In your skills'));
  result.skillFile = readFileSync(skillFile, 'utf8');

  await press('#btn-show-memory');
  await step('brain', ({ page: open, memory: text }) => open[0] === 'tab-brain' && text.includes('characters'));
  await press('#btn-open-rules');
  await until(() => opened.length > 0, 'the rules opened');
  result.opened = opened;
  await press('#btn-add-memory');
  await step('asking', ({ dialog }) => dialog !== null);
  await page("document.querySelector('[role=dialog] input').value = 'I like tea'; document.querySelector('[role=dialog] form').requestSubmit(); 0");
  await step('typed', ({ dialog }) => dialog === null);
  result.fileAtLast = readFileSync(memory.file, 'utf8');

  await press('#btn-add-key');
  await step('keyForm', ({ dialog }) => dialog === 'Add a key');
  await page("document.querySelectorAll('[role=dialog] input').forEach((each, i) => { each.value = ['MAPS', 'made-up-key-0001'][i]; }); document.querySelector('[role=dialog] form').requestSubmit(); 0");
  await step('keySaved', ({ keys }) => keys[0]?.[0] === 'MAPS');
  await press('#key-list button');
  await step('giving', ({ dialog }) => dialog === 'Give MAPS to an agent');
  await page("document.querySelectorAll('[role=dialog] input')[0].value = 'MAPS_API_KEY'; document.querySelector('[role=dialog] form').requestSubmit(); 0");
  await step('given', ({ keys }) => keys.length === 2);
  result.gets = agentKeys.take('one');
  result.isShown = await page("document.documentElement.outerHTML.includes('made-up')");
  await press('#key-list li:nth-child(2) button');
  await step('takenBack', ({ keys }) => keys.length === 1);

  await press('#btn-show-settings');
  await step('settings', ({ page: open }) => open[0] === 'tab-workspace');
  await press('[data-tab="tab-brain"]');
  await step('brainFromMenu', ({ page: open }) => open[0] === 'tab-brain');
  end(result);
}
app.whenReady().then(start).catch((err) => end({ error: err.stack }));
