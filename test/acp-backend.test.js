/** The ACP engine against a fake agent: real processes and real protocol, no model and no network. */
import assert from 'node:assert/strict';
import { once, EventEmitter } from 'node:events';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { AcpBackend } from '../runtime/main/engine/backends/acp-backend.js';
import { findProgram } from '../runtime/main/engine/backends/acp-process.js';
import { createSavedSessions } from '../runtime/main/engine/backends/saved-sessions.js';

const AGENT = fileURLToPath(new URL('./helpers/fake-acp-agent.mjs', import.meta.url));
const isAlive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

function setup(t, { options = {}, saved = {}, askUser = async () => null, ...deps } = {}) {
    const bus = new EventEmitter();
    const sent = [];
    const backend = new AcpBackend({ id: 'fake', name: 'Fake', command: process.execPath, args: [AGENT] }, {
        send: (channel, data) => { sent.push([channel, data]); bus.emit('sent'); },
        askUser,
        getStartFolder: async () => tmpdir(),
        getWorkingFolder: async () => path.dirname(AGENT),
        folderGuard: { allow: async () => true },
        savedSessions: { get: (key) => saved[key] ?? null, set: async (key, id) => { saved[key] = id; } },
        env: { ...process.env, FAKE_ACP: JSON.stringify(options) },
        version: '0.0.0',
        debugLog: () => { },
        ...deps
    });
    t.after(() => backend.shutdown());

    const chats = (runId) => sent.map(([, data]) => data).filter((data) => data.event === 'chat' && data.payload.runId === runId).map((data) => data.payload);
    const until = async (find) => {
        for (;;) {
            const found = find();
            if (found) return found;
            await once(bus, 'sent', { signal: AbortSignal.timeout(20_000) });
        }
    };
    const request = (method, params = {}) => new Promise((resolve, reject) => {
        backend.executeRequest({ type: 'req', id: '1', method, params }, (ok, data, error) => resolve({ ok, data, error })).catch(reject);
    });
    const end = (runId) => until(() => chats(runId).find((payload) => payload.state !== 'delta'));
    const post = (message, runId = message, sessionKey = 'main', extra = {}) => request('chat.send', { sessionKey, message, idempotencyKey: runId, ...extra });
    const chat = async (...args) => { await post(...args); return end(args[1] ?? args[0]); };
    return { backend, sent, saved, chats, until, request, end, post, chat };
}
const textOf = (payload) => payload.message.content[0].text;

test('a prompt starts the agent, streams the reply and reports usage once', async (t) => {
    const { backend, saved, chats, chat, post } = setup(t, { options: { noise: true } });
    assert.equal(await backend.isAvailable(), true);
    assert.equal(backend.isConnected(), false);
    assert.deepEqual(await post('hello', 'r1'), { ok: true, data: { runId: 'r1', status: 'started' }, error: undefined });
    const final = await chat('hello', 'r2');
    assert.equal(backend.isConnected(), true);
    assert.deepEqual(chats('r1').map((payload) => payload.state), ['delta', 'delta', 'final']);
    assert.equal(textOf(chats('r1')[2]), 'Hi there');
    assert.deepEqual(final.usage, { inputTokens: 100, outputTokens: 2, cost: null });
    assert.equal(final.meta.model, 'Fake');
    assert.match(saved.main, /^s/);
});

test('each chat has its own session, and the transcript is kept for the interface', async (t) => {
    const { saved, chat, request } = setup(t);
    await Promise.all([chat('hello', 'a', 'main'), chat('hello', 'b', 'other')]);
    assert.notEqual(saved.main, saved.other);
    assert.deepEqual((await request('chat.history', { sessionKey: 'main' })).data.messages,
        [{ role: 'user', content: 'hello' }, { role: 'assistant', content: 'Hi there' }]);
    assert.deepEqual((await request('chat.history', { sessionKey: 'new' })).data.messages, []);
});

test('a saved chat is reopened with its history, which is not streamed as a new reply', async (t) => {
    const { saved, sent, chat, request } = setup(t, { saved: { main: 'old' } });
    const { data } = await request('chat.history', { sessionKey: 'main' });
    assert.deepEqual(data.messages, [{ role: 'user', content: 'Earlier question' }, { role: 'assistant', content: 'Earlier answer' }]);
    assert.deepEqual(sent, []);
    assert.equal((await chat('hello')).usage, undefined);
    assert.equal(saved.main, 'old');
});

test('a saved chat the agent has forgotten is replaced by a new one', async (t) => {
    const { saved, sent, chat } = setup(t, { saved: { main: 'old' }, options: { forgetful: true } });
    assert.equal(textOf(await chat('hello')), 'Hi there');
    assert.match(saved.main, /^s/);
    const [note, ...others] = sent.map(([, data]) => data).filter((data) => data.payload?.stream === 'note');
    assert.match(note.payload.data.text, /no longer remembers this chat/);
    assert.equal(note.payload.sessionKey, 'main');
    assert.deepEqual(others, []);
});

test('two agents run side by side, each chat in its own folder, and a crash stays with its own', async (t) => {
    const folders = { one: path.dirname(AGENT), two: tmpdir() };
    const [a, b] = [0, 1].map(() => setup(t, { getWorkingFolder: async (sessionKey) => folders[sessionKey] }));
    const where = async (agent, key) => JSON.parse(textOf(await agent.chat('where', `where-${key}`, key))).opened;
    assert.deepEqual(await where(a, 'one'), [folders.one]);
    assert.deepEqual(await where(a, 'two'), [folders.one, folders.two]);
    assert.deepEqual(await where(b, 'two'), [folders.two]);
    assert.equal((await a.chat('crash', 'r1', 'one')).state, 'error');
    assert.equal(b.backend.isConnected(), true);
    assert.equal(textOf(await b.chat('hello', 'r2', 'two')), 'Hi there');
});

test('reset forgets the session', async (t) => {
    const { saved, chat, request } = setup(t);
    await chat('hello', 'r1');
    const before = saved.main;
    await request('sessions.reset', { key: 'main' });
    assert.equal(saved.main, null);
    await chat('hello', 'r2');
    assert.notEqual(saved.main, before);
});

test('permission reaches the user with every option, and the pressed one goes back', async (t) => {
    const questions = [];
    const { chat } = setup(t, { askUser: async (question) => { questions.push(question); return 'always'; } });
    assert.deepEqual(JSON.parse(textOf(await chat('permission'))), { outcome: { outcome: 'selected', optionId: 'always' } });
    assert.equal(questions[0].message, 'Fake wants to: Delete files');
    assert.equal(questions[0].detail, '$ rm -rf build');
    assert.equal(questions[0].sessionKey, 'main');
    assert.deepEqual(questions[0].choices.map(({ id }) => id), ['always', 'once', 'no']);
});

test('permission is refused when the user says no, or cannot be asked', async (t) => {
    let answer = async () => null;
    const { chat } = setup(t, { askUser: () => answer() });
    const refused = { outcome: { outcome: 'selected', optionId: 'no' } };
    assert.deepEqual(JSON.parse(textOf(await chat('permission', 'r1'))), refused);
    answer = async () => { throw new Error('UI prompt timed out'); };
    assert.deepEqual(JSON.parse(textOf(await chat('permission', 'r2'))), refused);
});

test('stopping a turn withdraws its question and never approves it', async (t) => {
    let asked;
    const waiting = new Promise((resolve) => { asked = resolve; });
    let signal;
    const { request, post, end } = setup(t, {
        askUser: (_question, abort) => new Promise((resolve) => { signal = abort; asked(); abort.addEventListener('abort', () => resolve('once')); })
    });
    await post('wait-permission', 'r1');
    await waiting;
    await request('chat.abort', { sessionKey: 'main' });
    assert.equal(signal.aborted, true);
    assert.equal((await end('r1')).state, 'final');
});

test('the agent starts outside the folder, and enters it only after a yes', async (t) => {
    const asked = [];
    let answer = false;
    const { chat, post, end, request } = setup(t, {
        askUser: async (question) => { asked.push(question.sessionKey); return answer ? 'open' : 'no'; },
        folderGuard: { allow: async (_folder, _name, ask) => await ask({ title: 'Open?' }) === 'open' }
    });
    assert.match((await chat('where', 'r1')).errorMessage, /did not open this chat's folder/);
    answer = true;
    const { started, opened } = JSON.parse(textOf(await chat('where', 'r2')));
    assert.deepEqual(opened, [path.dirname(AGENT)], 'the refused folder never reached the agent');
    assert.notEqual(started, path.dirname(AGENT));
    assert.deepEqual(asked, ['main', 'main']);
    await post('hello', 'r3');
    await end('r3');
    assert.equal(asked.length, 2, 'an open chat is not asked about again');
    await request('sessions.reset', { key: 'main' });
});

test('stopping a chat withdraws its question about the folder', async (t) => {
    let asked;
    const waiting = new Promise((resolve) => { asked = resolve; });
    const { post, request, end } = setup(t, {
        askUser: (_question, signal) => new Promise((resolve) => { signal.addEventListener('abort', () => resolve(null)); asked(); }),
        folderGuard: { allow: async (_folder, _name, ask) => await ask({}) === 'open' }
    });
    await post('hello', 'r1');
    await waiting;
    await request('chat.abort', { sessionKey: 'main' });
    assert.equal((await end('r1')).state, 'final');
});

test('the agent gets no file access from DRAM', async (t) => {
    const { chat } = setup(t);
    assert.equal(JSON.parse(textOf(await chat('file'))).error.code, -32601);
});

test('stop ends the running turn, drops the waiting one, and the chat still works', async (t) => {
    const { request, post, until, chats, end, chat } = setup(t);
    await post('wait', 'r1');
    await until(() => chats('r1').length > 0);
    await post('hello', 'r2');
    await request('chat.abort', { sessionKey: 'main' });
    assert.equal((await end('r1')).state, 'final');
    assert.equal((await end('r2')).message, undefined);
    assert.equal(textOf(await chat('hello', 'r3')), 'Hi there');
});

test('an agent that ignores a cancel does not block the chat', async (t) => {
    const { backend, request, post, end, until, chat } = setup(t, { cancelTimeoutMs: 50 });
    await backend.initialize();
    await chat('hello', 'r0');
    await post('deaf', 'r1');
    await until(() => true);
    await sleep(50);
    await request('chat.abort', { sessionKey: 'main' });
    assert.equal((await end('r1')).state, 'final');
    assert.equal(textOf(await chat('hello', 'r2')), 'Hi there');
});

test('a crash fails the turn with the reason, and the next message starts the agent again', async (t) => {
    const { backend, sent, chat } = setup(t);
    assert.match((await chat('crash')).errorMessage, /^Fake stopped unexpectedly \(code 3\): out of memory$/);
    assert.equal(backend.isConnected(), false);
    assert.deepEqual(sent.filter(([channel]) => channel === 'socket:status'), [['socket:status', 'disconnected']]);
    assert.equal(textOf(await chat('hello')), 'Hi there');
});

test('images are passed on, or refused clearly when the agent cannot read them', async (t) => {
    const attachments = [{ type: 'image', mimeType: 'image/png', fileName: 'a.png', content: 'data:image/png;base64,AAAA' }];
    const able = setup(t);
    assert.deepEqual(JSON.parse(textOf(await able.chat('echo', 'r', 'main', { attachments })))[1], { type: 'image', mimeType: 'image/png', data: 'AAAA' });
    const unable = setup(t, { options: { capabilities: {} } });
    assert.match((await unable.chat('echo', 'r', 'main', { attachments })).errorMessage, /cannot read images/);
});

test('failures to start say what to do', async (t) => {
    const signIn = setup(t, { options: { auth: true } });
    assert.match((await signIn.chat('hello')).errorMessage, /needs you to sign in/);
    const newer = setup(t, { options: { protocolVersion: 2 } });
    await assert.rejects(newer.backend.initialize(), /uses ACP version 2/);
    assert.equal(newer.backend.isConnected(), false);
    const missing = new AcpBackend({ id: 'x', name: 'X', command: 'dram-no-such-program', args: [] }, { env: process.env, debugLog: () => { } });
    assert.equal(await missing.isAvailable(), false);
    await assert.rejects(missing.initialize(), /X is not installed/);
});

test('requests it cannot serve are refused, without starting the agent', async (t) => {
    const { backend, request } = setup(t);
    const reply = await request('channels.status');
    assert.equal(reply.ok, false);
    assert.match(reply.error.message, /Unknown method/);
    assert.equal(backend.isConnected(), false);
});

test('shutdown stops a stubborn agent and everything it started', async (t) => {
    const { backend, chat } = setup(t, { options: { stubborn: true } });
    const childPid = Number(textOf(await chat('child')));
    assert.equal(isAlive(childPid), true);
    await backend.shutdown();
    for (let i = 0; i < 40 && isAlive(childPid); i++) await sleep(50);
    assert.equal(isAlive(childPid), false);
    assert.equal(backend.isConnected(), false);
});

test('a shutdown during the start leaves nothing running', async (t) => {
    const { backend } = setup(t);
    const starting = backend.initialize();
    await backend.shutdown();
    await assert.rejects(starting, /was stopped/);
    assert.equal(backend.isConnected(), false);
});

test('programs are found on the PATH only, never in the current folder', async () => {
    const name = path.basename(process.execPath, '.exe');
    const dir = path.dirname(process.execPath);
    assert.equal((await findProgram(name, { Path: dir })).toLowerCase(), process.execPath.toLowerCase());
    assert.equal(await findProgram(name, { PATH: '.' }), null);
    assert.equal(await findProgram(name, {}), null);
});

test('saved sessions are kept per chat, and the oldest are forgotten', async () => {
    const state = { values: {}, get(key) { return this.values[key]; }, async set(key, value) { this.values[key] = value; } };
    const sessions = createSavedSessions(state, 'fake');
    for (let i = 0; i < 60; i++) await sessions.set(`chat-${i}`, `id-${i}`);
    assert.equal(sessions.get('chat-0'), null);
    assert.equal(sessions.get('chat-59'), 'id-59');
    await sessions.set('chat-59', null);
    assert.equal(sessions.get('chat-59'), null);
});
