/**
 * Runs in Electron (test/team-view.test.js): the real team dialog, plan, board, tabs and list of chats, with a main process that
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
setTimeout(() => end({ error: `It took too long, after: ${Object.keys(result).at(-1)}` }), 30_000);

const PAGE = `<!doctype html><title>DRAM</title><link rel="stylesheet" href="/styles.css"><body>
<button id="btn-show-chat"><span id="chat-count"></span></button><button id="btn-chat-list"></button><div id="chat-tabs-list"></div>
<div class="chat-canvas-container" style="position: fixed; inset: 60px 0 0"><div id="chat-list" style="width: 200px"></div><div class="chat-main"><div id="panes"><div id="pane-left"><div id="message-container" class="scroll-canvas" style="height: 300px"></div></div></div>
<textarea id="message-input"></textarea></div><div id="team-panel" class="canvas-panel changes-panel team-panel collapsed" tabindex="-1" style="transition: none; width: 340px"></div></div>
<script type="module">
const asked = window.asked = [];
const never = () => () => { };
const engine = (id, usesFolder) => ({ id, name: id.toUpperCase(), usesFolder, usesDramModel: false, readsImages: true, canReview: true });
const copy = { id: 'copy', folder: '/w' };
const chats = [{ id: 'a', title: 'Chat', engineId: 'one', folder: '/w', started: true }];
let tell, message;
const plan = (id, title, after = []) => ({ id, title, details: 'Do ' + title, engineId: 'one', after, state: 'waiting', chatId: null, tries: [], isClash: false, why: '', summary: '', files: 0, startedAt: null, endedAt: null, tokens: null });
const team = { id: 'lead', goal: 'A shop', workers: ['one', 'two'], limit: 3, hasReview: true, phase: 'planning', tasks: [], isBrought: false, problem: '' };
window.news = (change, ...tasks) => { Object.assign(team, change); tasks.forEach((each, at) => Object.assign(team.tasks[at], each)); tell(structuredClone(team)); };
window.plan = () => window.news({ phase: 'draft', tasks: [plan('1', 'Doors <b>x</b>'), plan('2', 'Roof', ['1'])] });
window.say = (chatId, text) => { chats.push({ id: chatId, title: 'Doors', engineId: 'one', folder: '/t', started: true, worktree: copy }); message({ chatId, runId: 'r1', text, asked: 'Doors' }); };
window.dram = {
  socket: { send: (request) => asked.push(['send', request.params.message]) }, storage: { get: async () => null, set: async () => { } },
  gateway: { onEngineChanged: never, getEngines: async () => ({ engines: ['one', 'two', 'three'].map((id) => ({ id, isAvailable: true })) }) },
  util: { respondPrompt: async ({ value }) => { asked.push(['answer', value]); } },
  dialog: { showOpenDialog: async () => ({ canceled: true }) },
  layout: { onChanged: never },
  teams: {
    list: async () => [], onChanged: (each) => { tell = each; }, onMessage: (each) => { message = each; },
    start: async (request) => { asked.push(['start', request]); chats.push({ id: 'lead', title: 'Lead', engineId: 'one', folder: '/t', started: true, worktree: copy }); tell(structuredClone(team)); return { id: 'lead', problem: null }; },
    run: async (id, tasks) => { asked.push(['run', id, structuredClone(tasks)]); window.news({ phase: 'running', tasks: tasks.map((each) => ({ ...plan(each.id, each.title), ...each })) }); }
  },
  chats: {
    list: async () => ({ chats, open: ['a'], active: 'a', engines: [engine('one', true), engine('two', true), engine('three', false)], defaultEngineId: 'one', defaultFolder: '/w', problem: null }),
    getMessages: async () => [], onChanged: never, setTabs: async () => { }, rename: async () => { }, saveMessages: async () => { }, setUnseen: async () => { }, clearNotice: async () => { }, notify: async () => { },
    whyNoWorktree: async () => null, remove: async (id) => { asked.push(['remove', id]); window.news({}, { chatId: null, tries: [] }); }, onOpen: never
  }
};
const { elements } = await import('/modules/elements.js');
elements.messages = document.getElementById('message-container');
const { loadChats } = await import('/modules/chats.js');
const { initTabs } = await import('/modules/tabs.js');
const { initTeams } = await import('/modules/teams.js');
const { initTeamPanel } = await import('/components/team-panel.js');
const { initChatList } = await import('/components/chat-list.js');
const { addQuestion } = await import('/modules/questions.js');
const { endTurns } = await import('/modules/turns.js');
const { initChatWatch } = await import('/modules/chat-watch.js');
const { addMessageTo } = await import('/modules/renderer.js');
const { state } = await import('/modules/state.js');
const { showTeamDialog } = await import('/components/team-dialog.js');
await initTeams();
await loadChats();
initTabs();
initChatList();
initTeamPanel();
initChatWatch();
const panel = document.getElementById('team-panel');
const all = (selector, place = document) => [...place.querySelectorAll(selector)];
const words = (each) => each.textContent.trim();
window.ask = () => showTeamDialog('a');
window.goal = (text) => { document.querySelector('.team-dialog textarea').value = text; };
window.press = (text) => all('button').find((each) => words(each) === text || each.getAttribute('aria-label') === text).click();
window.question = () => addQuestion({ requestId: 'q1', sessionKey: 'w1', kind: 'choice', title: 'Allow this action?', message: 'ONE wants to run this', detail: 'npm test', choices: [{ id: 'yes', label: 'Allow once', tone: 'yes' }, { id: 'no', label: 'No', tone: 'no' }] });
window.leadSays = (text) => addMessageTo('lead', 'assistant', text);
window.quiet = endTurns;
window.type = (text) => { const field = panel.querySelector('.team-reply textarea'); field.focus(); field.value = text; field.dispatchEvent(new Event('input')); field.setSelectionRange(4, 4); };
window.title = (at, text) => { const field = all('.team-edit-head input', panel)[at]; field.value = text; field.dispatchEvent(new Event('input')); };
window.seen = () => {
  const field = panel.querySelector('.team-reply textarea');
  const of = (name) => window.asked.filter(([each]) => each === name).map(([, value]) => value);
  const dialog = document.querySelector('.team-dialog');
  const columns = all('.team-column', panel);
  return {
    dialog: dialog ? { title: words(dialog.querySelector('.dialog-choice-title')), status: words(dialog.querySelector('.agents-status')), ticks: all('.team-tick span', dialog).map(words) } : null,
    titles: all('.team-edit-head input', panel).map(({ value }) => value), status: panel.querySelector('.agents-status')?.textContent ?? '',
    columns: Object.fromEntries(columns.map((each) => [each.querySelector('.team-column-title').firstChild.textContent, all('.team-title', each).map(words)])),
    across: new Set(columns.map((each) => Math.round(each.getBoundingClientRect().left))).size,
    buttons: all('button', panel).map(words), words: panel.textContent, tabs: all('.tab-name').map(words), list: all('.chat-row').map(words),
    reply: field && { value: field.value, isFocused: field === document.activeElement, at: field.selectionStart }, answers: of('answer'), removed: of('remove'), focus: document.activeElement?.id, chat: state.currentSessionId,
    sent: window.asked.filter(([name]) => name === 'send').map(([, text]) => text), asked: window.asked,
    over: all('*', panel).filter((each) => each.getBoundingClientRect().right > panel.getBoundingClientRect().right + 1).map((each) => String(each.className))
  };
};
window.wide = (width) => { panel.style.width = width + 'px'; panel.style.maxWidth = 'none'; };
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
  await step('asking', 'ask()', ({ dialog }) => dialog !== null);
  await step('noGoal', "press('Start')", ({ dialog }) => dialog?.status !== '');
  await step('planning', "goal('A shop'); press('Start')", ({ dialog, status }) => dialog === null && status.startsWith('The lead reads'));
  await step('draft', 'plan()', ({ titles }) => titles.length === 2);
  await step('more', "title(0, 'Doors, changed'); press('Add a task')", ({ titles }) => titles.length === 3);
  await step('less', "press('Take out task 3')", ({ titles }) => titles.length === 2);
  await step('started', "press('Start 2 tasks')", ({ columns }) => 'Waiting' in columns);
  // The copy of a task is made before its chat is there. The line of the board is drawn again each second.
  await step('starting', "leadSays('The words of the lead'); news({}, { state: 'working', startedAt: Date.now() }); window.since = Date.now()", ({ columns }) => 'Working' in columns);
  await page('new Promise((resolve) => setTimeout(resolve, 1100))');
  await step('starting', '', () => true);
  await step('board', "say('w1', 'DO THE DOORS'); news({}, { chatId: 'w1', tries: ['w0'] })", ({ sent, columns }) => sent.length === 1 && 'Working' in columns);
  await step('question', 'question()', ({ columns }) => 'Needs you' in columns);
  await step('tooSoon', "press('Allow once')", () => true);
  await page('new Promise((resolve) => setTimeout(resolve, 600))');
  await step('answered', "press('Allow once')", ({ answers, columns }) => answers.length === 1 && 'Working' in columns);
  await step('blocked', "news({}, { state: 'stuck', why: 'The same lines changed in two tasks.' })", ({ columns }) => 'Needs you' in columns);
  await step('clash', 'news({}, { isClash: true })', ({ reply }) => reply === null);
  await step('unclash', 'news({}, { isClash: false })', ({ reply }) => reply !== null);
  await step('typed', "quiet(); type('Make them blue'); news({}, { why: 'The same lines changed.' })", ({ words }) => words.includes('The same lines changed.'));
  await step('replied', "press('Send')", ({ sent }) => sent.length === 2);
  await step('opened', "press('Open chat')", ({ chat }) => chat === 'w1');
  await step('wide', 'wide(900)', ({ across }) => across > 1);
  await step('done', "wide(340); news({ phase: 'done' }, { state: 'done', why: '', files: 2, endedAt: Date.now() }, { state: 'done' })", ({ columns }) => Object.keys(columns).join() === 'Done');
  await step('brought', 'news({ isBrought: true })', ({ buttons }) => buttons.includes('Tidy up...'));
  await step('tidied', "press('Tidy up...'); setTimeout(() => press('Delete them'), 300)", ({ removed }) => removed.length === 2);
  result.caching = { kind: await page("fetch('/modules/teams.js').then((answer) => answer.headers.get('cache-control'))") };
  result.problems = problems;
  end(result);
}

app.whenReady().then(start).catch((err) => end({ error: err.stack }));
