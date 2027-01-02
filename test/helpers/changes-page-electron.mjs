/**
 * Runs in Electron (test/changes-page.test.js): the real Changes panel with the real copies of a folder, and a user who
 * undoes a part, ticks files and looks at all turns. It writes what was on screen after each step.
 */
import { app, BrowserWindow, ipcMain, protocol } from 'electron';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { serveApp } from '../../runtime/main/app-protocol.js';
import { TurnRecorder } from '../../runtime/main/checkpoints/turn-recorder.js';
import { createIpcOrchestrator } from '../../runtime/main/ipc-sender.js';
import { registerChangesHandlers } from '../../runtime/main/ipc/changes.js';

const root = process.argv.at(-1);
const runtime = path.resolve(import.meta.dirname, '../../runtime');
app.setPath('userData', path.join(root, 'user-data'));
protocol.registerSchemesAsPrivileged([{ scheme: 'dram', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);

const result = {};
const end = (result) => { writeFileSync(path.join(root, 'result.json'), JSON.stringify(result)); app.exit(0); };
setTimeout(() => end({ error: `It took too long, after: ${Object.keys(result).at(-1)}` }), 25_000);

const PAGE = `<!doctype html><title>DRAM</title><link rel="stylesheet" href="/styles.css"><body><textarea id="message-input"></textarea>
<div class="chat-canvas-container" style="position: fixed; inset: 0"><div class="chat-main"></div><div id="changes-panel" class="canvas-panel changes-panel collapsed" tabindex="-1" style="transition: none; width: 420px"></div></div>
<script type="module">
const { openChanges } = await import('/components/changes-panel.js');
const panel = document.getElementById('changes-panel');
const all = (selector, place = panel) => [...place.querySelectorAll(selector)];
window.open_ = (turn) => openChanges('a', turn);
window.press = (text) => all('button').find((each) => !each.disabled && each.textContent === text).click();
window.pick = (value) => { const box = panel.querySelector('.changes-picker'); box.value = value; box.dispatchEvent(new Event('change')); };
window.tick = (at) => all('.changes-kept input')[at].click();
window.answer = (text) => all('.dialog-choice-buttons button', document).find((each) => each.textContent === text).click();
window.seen = () => ({
  turns: all('.changes-picker option').map((each) => each.textContent.replace(/^Today [\\d:]+/, 'Today')), status: panel.querySelector('.agents-status')?.textContent,
  actions: all('.changes-actions button').map((each) => each.textContent), count: panel.querySelector('.changes-kept-count')?.textContent,
  files: all('.changes-file').map((file) => [file.querySelector('.changes-path').textContent, file.querySelector('.changes-about').textContent, file.querySelector('.changes-kept input').checked, !file.querySelector('.changes-file-body').hidden]),
  parts: all('.changes-part').map((each) => each.textContent), isReading: panel.textContent.includes('Reading the lines') || panel.textContent.includes('Looking at the changes'),
  focus: document.activeElement?.getAttribute('aria-label'), dialog: document.querySelector('.dialog-choice')?.textContent ?? null,
  over: all('*').filter((each) => each.getBoundingClientRect().right > panel.getBoundingClientRect().right + 1).map((each) => String(each.className)),
  scroll: Math.round(panel.querySelector('.changes-body')?.scrollTop ?? 0), at: Math.round(panel.querySelector('[data-part="1"]')?.getBoundingClientRect().top ?? 0)
});
window.ready = true;
</script>`;

const lines = (changes) => Array.from({ length: 60 }, (_, i) => changes[i + 1] ?? `line ${i + 1}\n`).join('');

async function start() {
  const folder = path.join(root, 'work');
  for (const each of ['start', 'work', 'data', 'home']) mkdirSync(path.join(root, each));
  writeFileSync(path.join(root, 'start', 'index.html'), PAGE);
  serveApp(protocol, { rendererDir: path.join(runtime, 'renderer'), otherDirs: { start: path.join(root, 'start'), shared: path.join(runtime, 'shared'), resources: path.join(runtime, '../resources') }, themeCss: async () => '' });
  const recorder = new TurnRecorder({
    place: path.join(root, 'data', 'copies'), data: path.join(root, 'data'), home: path.join(root, 'home'), env: process.env,
    getFolder: async () => folder, isOn: () => true, send() { }, tellCopying() { }, debugLog() { }
  });
  registerChangesHandlers(createIpcOrchestrator(ipcMain, console.log), recorder);
  const write = (files) => { for (const [name, content] of Object.entries(files)) writeFileSync(path.join(folder, name), content); };
  const turn = async (id, files) => { await recorder.before('a', id); write(files); await recorder.after(id); };
  write({ 'long.txt': lines({}), 'z.txt': '1\n' });
  await turn('t1', { 'long.txt': lines({ 5: 'five\n', 30: 'thirty\n', 55: 'fifty-five\n' }), 'z.txt': '2\n' });

  const window = new BrowserWindow({ show: false, width: 1000, height: 420, webPreferences: { sandbox: true, contextIsolation: true, preload: path.join(runtime, 'preload/index.cjs') } });
  const problems = [];
  window.webContents.on('console-message', ({ level, message }) => { if (level === 'error') problems.push(message); });
  await window.loadURL('dram://app/start/index.html');
  const page = (code) => window.webContents.executeJavaScript(code).catch((err) => { throw new Error(`${err.message}\n${code}\n${problems.join('\n')}`); });
  const step = async (name, code, isDone) => {
    if (code) await page(`${code}; 0`);
    for (const stop = Date.now() + 8000; Date.now() < stop; await new Promise((resolve) => setTimeout(resolve, 20))) {
      if (name !== 'page') result[name] = await page('seen()');
      if (name === 'page' ? await page('window.ready === true') : !result[name].isReading && isDone(result[name])) return;
    }
    throw new Error(`This did not happen: ${name} ${JSON.stringify(result[name])}\n${problems.join('\n')}`);
  };
  const long = () => readFileSync(path.join(folder, 'long.txt'), 'utf8');

  await step('page');
  await step('opened', 'open_(null)', ({ parts }) => parts.length === 3);
  await page("document.querySelector('[data-part=\"1\"]').scrollIntoView({ block: 'center' }); 0");
  result.before = await page('seen()');
  await step('partUndone', "document.querySelector('[data-part=\"1\"] button').click()", ({ parts, focus }) => parts[1]?.startsWith('undone') && focus?.includes('part 2'));
  result.isPartBack = long() === lines({ 5: 'five\n', 55: 'fifty-five\n' });
  await step('wholeAsked', "document.querySelector('[aria-label=\"Undo long.txt\"]').click()", ({ dialog }) => dialog !== null);
  await step('wholeUndone', "answer('Undo')", ({ dialog, files }) => dialog === null && files[0]?.[1] === '+3 -3, undone');
  result.isWholeBack = long() === lines({});
  await step('putBack', "press('Put back (1 file)')", ({ files, status }) => /put back/.test(status) && files[0]?.[1].includes('partly'));
  await step('ticked', 'tick(0)', ({ count }) => /1 of 2/.test(count));

  await turn('t2', { 'z.txt': '3\n' });
  await step('all', "open_('*')", ({ turns }) => turns.length === 3);
  await step('allTicked', 'tick(1)', ({ count }) => /all 2/.test(count));
  await step('newest', "pick('t2')", ({ files }) => files.length === 1);
  end(result);
}

app.whenReady().then(start).catch((err) => end({ error: err.stack }));
