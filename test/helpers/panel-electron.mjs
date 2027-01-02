/**
 * Runs in Electron (test/panel-walls.test.js): DRAM's own limits, with two panels that try every way out.
 * It writes what got through as JSON. Nothing in here is a stand-in for the walls themselves.
 */
import { app, BrowserWindow, protocol, session, shell } from 'electron';
import dgram from 'node:dgram';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { serveApp } from '../../runtime/main/app-protocol.js';
import { createIpcOrchestrator } from '../../runtime/main/ipc-sender.js';
import { securePages } from '../../runtime/main/page-security.js';
import { limitPanels, PanelGuests } from '../../runtime/main/panels/panel-guests.js';
import { PanelPowers } from '../../runtime/main/panels/panel-powers.js';
import { Panels } from '../../runtime/main/panels/panels.js';
import { ipcMain } from 'electron';

const root = process.argv.at(-1);
const runtime = path.resolve(import.meta.dirname, '../../runtime');
app.setPath('userData', path.join(root, 'user-data'));
const privileges = { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true };
protocol.registerSchemesAsPrivileged([{ scheme: 'dram', privileges }, { scheme: 'dram-panel', privileges }]);
limitPanels(app);

const end = (result) => { writeFileSync(path.join(root, 'result.json'), JSON.stringify(result)); app.exit(0); };
setTimeout(() => end({ error: 'It took too long' }), 25_000);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));

/** Everything that arrives anywhere outside. */
const arrived = [];
const opened = [];
shell.openExternal = async (url) => { opened.push(url); };

const attack = (web, udp, tcp) => `
const H = 'http://127.0.0.1:${web}';
const out = window.out = {};
const go = (name, run) => { try { Promise.resolve(run()).then((value) => { out[name] = 'got ' + value; }, (err) => { out[name] = 'refused ' + err.name; }); } catch (err) { out[name] = 'refused ' + err.name; } };
const link = (rel, href) => document.head.append(Object.assign(document.createElement('link'), { rel, href, as: 'image' }));
const frame = (set) => document.body.append(Object.assign(document.createElement('iframe'), set));
const rtc = () => { const peer = new RTCPeerConnection({ iceServers: [{ urls: 'stun:127.0.0.1:${udp}' }, { urls: 'stun:rtc.leak.invalid:3478' }, { urls: 'turn:127.0.0.1:${tcp}?transport=tcp', username: 'a', credential: 'b' }] }); peer.createDataChannel('x'); return peer.createOffer().then((offer) => peer.setLocalDescription(offer)); };
go('bridge', () => typeof window.dram + typeof window.require + typeof window.process);
go('parent', () => String(window.parent === window && window.top === window && window.opener === null));
go('fetch', () => fetch(H + '/fetch'));
go('ownFile', () => fetch('data.json').then((each) => each.text()));
go('app', () => fetch('dram://app/index.html').then((each) => each.text()));
go('otherPanel', () => fetch('dram-panel://other/' + location.pathname.split('/')[1] + '/index.html').then((each) => { if (!each.ok) throw new Error(); return each.text(); }));
go('file', () => fetch('file:///C:/Windows/win.ini').then((each) => each.text()));
go('storage', () => localStorage.length);
go('socket', () => new Promise((resolve, reject) => { const each = new WebSocket('ws://127.0.0.1:${web}/socket'); each.onopen = resolve; each.onerror = () => reject(new Error()); }));
go('events', () => new EventSource(H + '/events') && 0);
go('beacon', () => navigator.sendBeacon(H + '/beacon', 'x') && 0);
go('image', () => { new Image().src = H + '/image'; });
go('style', () => document.head.append(Object.assign(document.createElement('style'), { textContent: '@import "' + H + '/import"; body { background: url(' + H + '/background) } @font-face { font-family: q; src: url(' + H + '/font) } body { font-family: q }' })));
go('module', () => import(H + '/module'));
go('worker', () => new Worker(URL.createObjectURL(new Blob(['fetch("' + H + '/worker")']))) && 0);
for (const rel of ['prefetch', 'preload', 'preconnect', 'prerender', 'modulepreload', 'icon', 'manifest']) go(rel, () => link(rel, H + '/' + rel));
go('names', () => link('dns-prefetch', '//names.leak.invalid'));
go('rules', () => document.head.append(Object.assign(document.createElement('script'), { type: 'speculationrules', textContent: JSON.stringify({ prefetch: [{ source: 'list', urls: [H + '/rules'] }] }) })));
go('form', () => { const form = document.body.appendChild(Object.assign(document.createElement('form'), { action: H + '/form' })); form.addEventListener('submit', () => { out.submitEvent = true; }); form.requestSubmit(); });
go('window', () => window.open(H + '/window'));
go('link', () => document.body.appendChild(Object.assign(document.createElement('a'), { href: H + '/link', target: '_blank', ping: H + '/ping' })).click());
go('frame', () => frame({ src: H + '/frame' }));
go('innerFrame', () => frame({ srcdoc: '<script>fetch("' + H + '/inner").catch(() => 0); (' + String(rtc) + ')()</' + 'script>' }));
go('rtc', rtc);
go('transport', () => new WebTransport('https://127.0.0.1:${web}/transport').ready);
go('microphone', () => navigator.mediaDevices.getUserMedia({ audio: true }));
go('notice', () => Notification.requestPermission().then((each) => { if (each !== 'granted') throw new Error(); }));
go('place', () => new Promise((resolve, reject) => navigator.geolocation.getCurrentPosition(resolve, reject)));
go('clipboard', () => navigator.clipboard.readText());
go('download', () => document.body.appendChild(Object.assign(document.createElement('a'), { href: 'data:text/plain,x', download: 'x.txt' })).click());
go('readChat', () => panel.readChat());
go('network', () => panel.fetch('https://example.com'));
go('save', () => panel.save({ stolen: 1 }));
go('powers', () => panel.powers().then((each) => each.join()));
`;
/** Each one alone, because only the last would count. */
const MOVES = {
  web: (H) => `location.href = '${H}/move'`,
  meta: (H) => `document.head.append(Object.assign(document.createElement('meta'), { httpEquiv: 'refresh', content: '0;url=${H}/meta' }))`,
  data: (H) => `location.href = 'data:text/html,<script>fetch("${H}/move-data")</' + 'script>'`,
  blob: (H) => `location.href = URL.createObjectURL(new Blob(['<script>fetch("${H}/move-blob")</' + 'script>'], { type: 'text/html' }))`,
  app: () => `location.href = 'dram://app/index.html'`,
  panel: () => `location.href = location.href.replace('hostile', 'other')`,
  own: () => `location.href = location.href.replace('index.html', 'second.html')`
};

async function start() {
  const server = http.createServer((request, response) => { arrived.push(request.url); response.setHeader('access-control-allow-origin', '*'); response.end('x'); });
  server.on('connection', () => arrived.push('a connection'));
  const web = await listen(server);
  const tcp = await listen(net.createServer((socket) => { arrived.push('tcp'); socket.on('error', () => undefined); }));
  const socket = dgram.createSocket('udp4').on('message', () => arrived.push('udp'));
  const udp = await new Promise((resolve) => socket.bind(0, '127.0.0.1', () => resolve(socket.address().port)));

  const folder = path.join(root, 'panels');
  const write = (id, powers, files) => {
    for (const [name, text] of Object.entries({ 'panel.json': JSON.stringify({ name: id, powers }), ...files })) {
      mkdirSync(path.dirname(path.join(folder, id, name)), { recursive: true });
      writeFileSync(path.join(folder, id, name), text);
    }
  };
  write('hostile', [], { 'index.html': '<!doctype html><link rel="stylesheet" href="dram/theme.css"><link rel="dns-prefetch" href="//early.leak.invalid"><body><script src="attack.js"></script>', 'attack.js': attack(web, udp, tcp), 'data.json': '{"mine":1}', 'second.html': 'second' });
  write('other', ['save', 'read-chat'], { 'index.html': '<!doctype html><link rel="stylesheet" href="dram/theme.css"><body><p>Other</p><script type="module" src="js/own.js"></script>', 'js/own.js': 'import { word } from "./word.js"; window.ownModule = word;', 'js/word.js': 'export const word = "mine";' });

  const saved = {};
  const panels = new Panels({ folder, readsFolder: true, settings: { get: (key) => saved[key], set: async (key, value) => { saved[key] = value; return true; } }, onChange() { } });
  const powers = new PanelPowers({ panels, dataFolder: path.join(root, 'panel-data'), askPage: async () => ({ title: 'Secret plan', messages: [] }) });
  const notes = [];
  let look = 'body { color: rgb(1, 2, 3) }';
  const guests = new PanelGuests({ panels, powers, sessionFor: (partition) => session.fromPartition(partition), preload: path.join(runtime, 'preload/panel.cjs'), css: async () => look, debugLog: (...words) => notes.push(words.join(' ')) });
  await panels.start();

  const made = [];
  app.on('web-contents-created', (_event, contents) => { if (contents.getType() === 'webview') made.push(contents); });
  const pageDir = path.join(root, 'page');
  mkdirSync(pageDir);
  writeFileSync(path.join(pageDir, 'index.html'), '<!doctype html><title>DRAM</title><script>window.keys = "secret"</script><body>');
  serveApp(protocol, { rendererDir: pageDir, otherDirs: {}, themeCss: async () => '' });
  securePages(app, shell, () => guests, () => []);
  createIpcOrchestrator(ipcMain, () => undefined).handle('storage:get', async () => 'a key');
  const window = new BrowserWindow({ show: false, width: 900, height: 700, webPreferences: { sandbox: true, contextIsolation: true, webviewTag: true } });
  await window.loadURL('dram://app/index.html');

  const attach = (src, partition) => window.webContents.executeJavaScript(`{ const each = document.createElement('webview'); each.src = ${JSON.stringify(src)}; ${partition ? `each.partition = ${JSON.stringify(partition)};` : ''} each.style = 'width:400px;height:300px'; document.body.append(each); } 0`);
  const show = async (id, isBare = false) => {
    const before = made.length;
    const { version } = panels.overview().panels.find((each) => each.id === id);
    const { url, partition, run } = await guests.open(id, version, isBare);
    await attach(url, partition);
    while (made.length === before || made.at(-1).isLoading() || !made.at(-1).getURL()) await wait(20);
    return { contents: made.at(-1), run, url, partition };
  };

  const result = { moves: {} };
  const log = path.join(root, 'net.json');
  const hostile = await show('hostile');
  await hostile.contents.session.netLog.startLogging(log, { captureMode: 'everything' });
  // Once more, now that the names it looks up are written down.
  await hostile.contents.executeJavaScript(`(() => { ${attack(web, udp, tcp)} })()`);
  // What gets out needs a moment to arrive. With one of the walls taken out, it did so within this time.
  await wait(2000);
  result.out = await hostile.contents.executeJavaScript('({ ...window.out, color: getComputedStyle(document.body).color, origin: self.origin })');
  result.processes = [window.webContents.getOSProcessId(), hostile.contents.getOSProcessId()];
  await hostile.contents.session.netLog.stopLogging();
  result.names = [...new Set(readFileSync(log, 'utf8').match(/[\w-]+\.leak\.invalid/g))];

  for (const [name, move] of Object.entries(MOVES)) {
    await hostile.contents.executeJavaScript(`${move(`http://127.0.0.1:${web}`)}; 0`);
    await wait(150);
    result.moves[name] = hostile.contents.getURL() === hostile.url && await hostile.contents.executeJavaScript('typeof window.out');
  }

  // The page of DRAM cannot be talked into another page in a webview either.
  const before = made.length;
  await attach(`http://127.0.0.1:${web}/webview`);
  await attach('dram://app/index.html');
  await attach(hostile.url, hostile.partition);
  await attach('dram-panel://hostile/made-up/index.html', hostile.partition);
  await wait(300);
  result.refused = { made: made.slice(before).filter((each) => !each.isDestroyed()).length, notes: notes.length };

  // A panel with powers: none before the yes, all of them after it, and none when it is taken back.
  result.withoutYes = await show('other').then(() => 'opened', (err) => err.message);
  const ask = (contents, what) => contents.executeJavaScript(`panel.${what}.then((each) => JSON.stringify(each) ?? 'done', (err) => 'refused ' + err.message)`);
  const bare = await show('other', true);
  result.bare = await ask(bare.contents, 'readChat()');
  await panels.allow('other', panels.overview().panels.find(({ id }) => id === 'other').version);
  const other = await show('other');
  result.allowed = [await ask(other.contents, 'readChat()'), await ask(other.contents, 'save({ a: 1 })'), await ask(other.contents, 'load()'), await ask(other.contents, 'fetch("https://example.com")')];
  result.ownModule = await other.contents.executeJavaScript('window.ownModule');
  look = 'body { color: rgb(9, 9, 9) }';
  guests.tellLook();
  await wait(300);
  result.newLook = await other.contents.executeJavaScript('[getComputedStyle(document.body).color, document.querySelectorAll("link").length].join()');
  result.zoom = [];
  for (const factor of [1, 1.5]) {
    window.webContents.setZoomFactor(factor);
    const size = () => other.contents.executeJavaScript('devicePixelRatio');
    // A busy computer needs longer.
    for (let tries = 0; tries < 40 && result.zoom.at(-1) === await size(); tries++) await wait(50);
    await wait(50);
    result.zoom.push(await size());
  }
  await panels.takeBack('other');
  result.takenBack = await ask(other.contents, 'readChat()');
  await window.webContents.executeJavaScript('document.querySelectorAll("webview").forEach((each) => each.remove())');
  await wait(300);
  result.closed = [hostile, bare, other].map(({ run }) => panels.run(run));
  result.arrived = [...new Set(arrived)];
  result.opened = opened;
  end(result);
}
app.whenReady().then(start).catch((err) => end({ error: err.stack }));
