/** The model server engine against a real HTTP server on this computer: no model, no outside network. */
import assert from 'node:assert/strict';
import { once, EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { createChatFiles } from '../runtime/main/engine/backends/chat-files.js';
import { createImageFiles } from '../runtime/main/engine/backends/image-files.js';
import { HttpRestBackend } from '../runtime/main/engine/backends/http-rest-backend.js';
import { readModelServers } from '../runtime/main/engine/backends/model-servers.js';
import { TurnQueue } from '../runtime/main/engine/backends/turn-queue.js';

const KEY = 'test-key-123';
const textOf = (payload) => payload.message.content[0].text;
const sse = (...chunks) => chunks.map((chunk) => `data: ${typeof chunk === 'string' ? chunk : JSON.stringify(chunk)}\n\n`).join('');
const say = (content, more = {}) => ({ model: 'real-model', choices: [{ delta: { content }, ...more }] });
const END = sse({ choices: [{ delta: {}, finish_reason: 'stop' }] }, { choices: [], usage: { prompt_tokens: 12, completion_tokens: 3 } }, '[DONE]');

/** What the server does with each message. Anything else gets "Hi there". */
const REPLIES = {
    wait: (res) => res.write(sse(say('Part'))),
    thinking: (res) => res.end(sse({ choices: [{ delta: { reasoning_content: 'Hmm' } }] }, { choices: [{ delta: { reasoning: ' yes' } }] }, say('Done')) + END),
    long: (res) => res.end(sse(say('Cut', { finish_reason: 'length' }), '[DONE]')),
    repeat: (res) => res.end(sse(say('ha'), say('ha')) + END),
    broken: (res) => res.end(sse(say('Half'))),
    dropped: (res) => { res.write(sse(say('Half'))); setTimeout(() => res.destroy(), 20); },
    midway: (res) => res.end(sse(say('Half'), { error: { message: `bad ${KEY}` } })),
    garbage: (res) => res.end('data: {oops\n\n'),
    missing: (res) => { res.writeHead(404, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: { message: 'model "m" not found' } })); },
    page: (res) => { res.writeHead(500); res.end('<html>'); },
    whole: (res) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ choices: [{ message: { content: 'At once' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 2 } })); }
};

async function startServer(t) {
    const server = http.createServer(async (req, res) => {
        let body = '';
        for await (const chunk of req) body += chunk;
        const asked = { url: req.url, key: req.headers.authorization, body: body ? JSON.parse(body) : null };
        server.asked.push(asked);
        if (server.refusesKey) { res.writeHead(401); res.end(JSON.stringify({ error: 'key refused' })); return; }
        if (req.url === '/v1/models') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(server.models)); return; }
        const last = asked.body.messages.at(-1).content;
        res.on('close', () => { if (!res.writableEnded) server.emit('hung-up'); });
        (REPLIES[last] || ((r) => r.end(sse(say('Hi'), say(' there')) + END)))(res);
    });
    Object.assign(server, { asked: [], models: { data: [{ id: 'm' }, { id: 'n' }] }, refusesKey: false });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    server.stop = () => { server.closeAllConnections(); return new Promise((resolve) => server.close(resolve)); };
    t.after(() => server.stop());
    return server;
}

async function setup(t, { suffix = '/', chats } = {}) {
    const server = await startServer(t);
    const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'dram-chats-'));
    t.after(() => fs.rm(folder, { recursive: true, force: true }));
    const bus = new EventEmitter();
    const sent = [];
    const create = () => new HttpRestBackend(
        { id: 'local', name: 'Local', baseUrl: `http://127.0.0.1:${server.address().port}${suffix}`, model: 'm', apiKey: KEY },
        { send: (channel, data) => { sent.push([channel, data]); bus.emit('sent'); }, chats: chats || createChatFiles(folder), images: createImageFiles(path.join(folder, 'images')), debugLog: () => { } }
    );
    const backend = create();
    t.after(() => backend.shutdown());

    const payloads = (runId, event = 'chat') => sent.map(([, data]) => data).filter((data) => data.event === event && data.payload.runId === runId).map((data) => data.payload);
    const until = async (find) => {
        for (;;) {
            const found = find();
            if (found) return found;
            await once(bus, 'sent', { signal: AbortSignal.timeout(10_000) });
        }
    };
    const request = (method, params = {}, on = backend) => new Promise((resolve, reject) => {
        on.executeRequest({ method, params }, (ok, data, error) => resolve({ ok, data, error })).catch(reject);
    });
    const end = (runId) => until(() => payloads(runId).find((payload) => payload.state !== 'delta'));
    const post = (message, runId = message, more = {}) => request('chat.send', { sessionKey: 'main', message, idempotencyKey: runId, ...more });
    const chat = async (message, runId = message, more = {}) => { await post(message, runId, more); return end(runId); };
    const history = async (on) => (await request('chat.history', { sessionKey: 'main' }, on)).data.messages;
    const questions = () => server.asked.filter(({ body }) => body).map(({ body }) => body);
    return { server, folder, backend, create, sent, payloads, until, request, end, post, chat, history, questions };
}

test('the interface can ask which model it is, before the server is used', async (t) => {
    const { server, request } = await setup(t);
    const { sessionKey, engineId, info } = (await request('chat.info', { sessionKey: 'main' })).data;
    assert.deepEqual([sessionKey, engineId, info.model.name, server.asked.length], ['main', 'local', 'm', 0]);
});

test('a message connects, streams the reply, and reports tokens and the real model', async (t) => {
    const { server, backend, post, end, payloads, questions } = await setup(t);
    assert.equal(backend.isConnected(), false);
    assert.deepEqual(await post('hello', 'r1'), { ok: true, data: { runId: 'r1', status: 'started' }, error: undefined });
    const final = await end('r1');
    assert.equal(backend.isConnected(), true);
    assert.deepEqual(payloads('r1').map(({ state }) => state), ['delta', 'delta', 'final']);
    assert.equal(textOf(final), 'Hi there');
    assert.deepEqual(final.usage, { inputTokens: 12, outputTokens: 3, cost: null });
    assert.deepEqual(final.meta, { model: 'real-model' });
    assert.deepEqual(payloads('r1', 'agent').map(({ data }) => data.phase), ['start', 'end']);
    assert.ok(server.asked.every(({ key }) => key === `Bearer ${KEY}`));
    assert.deepEqual(questions()[0], { model: 'm', messages: [{ role: 'user', content: 'hello' }], stream: true, stream_options: { include_usage: true } });
});

test('each message carries the conversation, which survives a restart', async (t) => {
    const { create, chat, history, questions } = await setup(t, { suffix: '/v1/' });
    await chat('hello', 'r1');
    await chat('again', 'r2');
    const first = [{ role: 'user', content: 'hello' }, { role: 'assistant', content: 'Hi there' }];
    assert.deepEqual(questions()[1].messages, [...first, { role: 'user', content: 'again' }]);
    assert.deepEqual((await history(create())).slice(0, 2), first);
});

test('messages sent together wait for each other, and other chats do not', async (t) => {
    const { post, until, payloads, chat, questions } = await setup(t);
    await post('wait', 'r1');
    await until(() => payloads('r1').length > 0);
    await post('next', 'r2');
    assert.equal(textOf(await chat('hello', 'r3', { sessionKey: 'other' })), 'Hi there');
    assert.deepEqual(payloads('r2'), []);
    assert.equal(questions().length, 2);
});

test('stop hangs up, keeps what was said, drops the waiting message, and the chat still works', async (t) => {
    const { server, post, end, until, payloads, request, chat, history } = await setup(t);
    const hungUp = once(server, 'hung-up');
    await post('wait', 'r1');
    await until(() => payloads('r1').length > 0);
    await post('dropped-question', 'r2');
    await request('chat.abort', { sessionKey: 'main' });
    await hungUp;
    assert.deepEqual(Object.keys(await end('r1')).sort(), ['runId', 'sessionKey', 'state']);
    assert.equal((await end('r2')).message, undefined);
    assert.equal(textOf(await chat('hello', 'r3')), 'Hi there');
    assert.deepEqual((await history()).map(({ content }) => content), ['wait', 'Part', 'hello', 'Hi there']);
});

test('reset forgets the chat, also while a reply is running', async (t) => {
    const { folder, post, until, payloads, request, chat, history, questions } = await setup(t);
    await chat('hello', 'r1');
    await post('wait', 'r2');
    await until(() => payloads('r2').length > 0);
    assert.equal((await request('sessions.reset', { key: 'main' })).ok, true);
    assert.deepEqual(await history(), []);
    assert.deepEqual(await fs.readdir(folder), []);
    await chat('fresh', 'r3');
    assert.equal(questions().at(-1).messages.length, 1);
});

test('thinking, a reply that was cut short and a repeated word are shown correctly', async (t) => {
    const { chat, payloads } = await setup(t);
    assert.equal(textOf(await chat('thinking')), 'Done');
    assert.deepEqual(payloads('thinking', 'agent').filter(({ stream }) => stream === 'assistant').map(({ data }) => data.thinking), ['Hmm', ' yes']);
    assert.match(textOf(await chat('long')), /^Cut\n\n_Stopped: the reply reached the token limit\._$/);
    assert.equal(textOf(await chat('repeat')), 'haha');
    const whole = await chat('whole');
    assert.equal(textOf(whole), 'At once');
    assert.deepEqual(whole.usage, { inputTokens: 1, outputTokens: 2, cost: null });
});

test('a failed message says why, never shows the key, and is not sent again', async (t) => {
    const { backend, chat, history, questions } = await setup(t);
    const reasons = {
        missing: /^Local refused the request \(HTTP 404\): model "m" not found$/,
        page: /\(HTTP 500\): Internal Server Error$/,
        broken: /stopped before it was complete/,
        midway: /^Local: bad \[key\]$/,
        garbage: /could not be read/
    };
    for (const [message, reason] of Object.entries(reasons)) {
        const failed = await chat(message);
        assert.equal(failed.state, 'error');
        assert.match(failed.errorMessage, reason);
    }
    assert.equal(backend.isConnected(), true);
    assert.deepEqual(await history(), []);
    await chat('hello');
    assert.equal(questions().at(-1).messages.length, 1);
});

test('a lost server disconnects once, says so, and the chat works when it is back', async (t) => {
    const { server, backend, sent, chat } = await setup(t);
    const statuses = () => sent.filter(([channel]) => channel === 'socket:status').map(([, status]) => status);
    assert.match((await chat('dropped')).errorMessage, /connection to Local was lost/);
    assert.deepEqual(statuses(), ['disconnected']);
    assert.equal(textOf(await chat('hello', 'r1')), 'Hi there');

    const { port } = server.address();
    await server.stop();
    assert.match((await chat('hello', 'r2')).errorMessage, /could not reach Local\. Check that it is running/);
    assert.match((await chat('hello', 'r3')).errorMessage, /could not reach Local/);
    assert.deepEqual(statuses(), ['disconnected', 'disconnected']);
    assert.equal(await backend.isAvailable(), false);
    await assert.rejects(backend.initialize(), /could not reach Local/);
    assert.deepEqual(await backend.getModels(), [{ id: 'm', name: 'm', capabilities: ['chat'] }]);
    server.listen(port, '127.0.0.1');
    await once(server, 'listening');
    assert.equal(textOf(await chat('hello', 'r4')), 'Hi there');
});

test('connecting explains a refused key and a server of another kind', async (t) => {
    const { server, backend } = await setup(t);
    server.refusesKey = true;
    assert.equal(await backend.isAvailable(), true);
    await assert.rejects(backend.initialize(), /refused the request \(HTTP 401\): key refused/);
    server.refusesKey = false;
    server.models = { hello: 'world' };
    await assert.rejects(backend.initialize(), /did not answer like a model server/);
    assert.equal(backend.isConnected(), false);
    server.models = { data: [{ id: 'm' }, { id: 'n' }] };
    assert.deepEqual((await backend.getModels()).map(({ id }) => id), ['m', 'n']);
});

test('images go to the model, stay in the conversation, and a bad one is refused', async (t) => {
    const { chat, questions, create, request, end } = await setup(t);
    const attachments = [{ fileName: 'a.png', content: 'data:image/png;base64,AAAA' }];
    await chat('look', 'r1', { attachments });
    await chat('and now', 'r2');
    const sentImage = { role: 'user', content: [{ type: 'text', text: 'look' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }] };
    assert.deepEqual(questions()[0].messages, [sentImage]);
    assert.deepEqual(questions()[1].messages[0], sentImage);
    assert.match((await chat('bad', 'r3', { attachments: [{ fileName: 'b.png', content: 'nope' }] })).errorMessage, /could not read the attachment b\.png/);
    await request('chat.send', { sessionKey: 'main', message: 'again', idempotencyKey: 'r4' }, create());
    await end('r4');
    assert.deepEqual(questions().at(-1).messages[0], sentImage, 'the model still sees it after a restart');
});

test('a chat that cannot be saved is still answered', async (t) => {
    const { chat, history } = await setup(t, { chats: { load: async () => [], save: async () => { throw new Error('disk full'); } } });
    assert.equal(textOf(await chat('hello')), 'Hi there');
    assert.equal((await history()).length, 2);
});

test('shutdown ends a running reply, and methods it does not have are refused', async (t) => {
    const { backend, post, end, until, payloads, request } = await setup(t);
    await post('wait', 'r1');
    await until(() => payloads('r1').length > 0);
    await backend.shutdown();
    assert.equal((await end('r1')).state, 'final');
    assert.equal(backend.isConnected(), false);
    assert.match((await request('channels.status')).error.message, /Unknown method/);
});

test('chat files: a strange key stays inside the folder, and a damaged file is kept and reported', async (t) => {
    const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'dram-chats-'));
    t.after(() => fs.rm(folder, { recursive: true, force: true }));
    const store = createChatFiles(folder);
    const messages = [{ role: 'user', content: 'caf\u00e9' }];
    assert.deepEqual(await store.load('../../x'), []);
    await store.save('../../x', messages);
    assert.deepEqual(await store.load('../../x'), messages);
    const [file] = await fs.readdir(folder);
    assert.match(file, /^[0-9a-f]{32}\.json$/);
    await fs.writeFile(path.join(folder, file), '{"messages":[{"role":"system"}]}');
    await assert.rejects(store.load('../../x'), /could not read the saved chat/);
    assert.equal((await fs.readdir(folder)).length, 1);
    await store.save('../../x', []);
    assert.deepEqual(await store.load('../../x'), []);
});

test('a turn that fails does not block the queue', async () => {
    const queue = new TurnQueue();
    const failed = queue.add('a', async () => { throw new Error('no'); });
    const next = queue.add('a', async (isCancelled) => isCancelled());
    queue.cancelAll();
    await assert.rejects(failed, /no/);
    assert.equal(await next, true);
    assert.equal(await queue.add('a', async (isCancelled) => isCancelled()), false);
});

test('saved servers are read one by one, and an incomplete one is left out', () => {
    const baseUrl = 'http://127.0.0.1:11434';
    assert.deepEqual(readModelServers({
        good: { name: 'Mine', baseUrl, model: 'm', apiKey: KEY },
        plain: { baseUrl, model: 'm' },
        'Bad/Id': { baseUrl, model: 'm' },
        file: { baseUrl: 'file:///c:/x', model: 'm' },
        unfinished: { baseUrl },
        empty: null
    }), [
        { id: 'server-good', name: 'Mine', baseUrl, model: 'm', apiKey: KEY },
        { id: 'server-plain', name: '127.0.0.1:11434', baseUrl, model: 'm', apiKey: null }
    ]);
    for (const nothing of [undefined, null, 'x', []]) assert.deepEqual(readModelServers(nothing), []);
});
