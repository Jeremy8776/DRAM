/** Testing a tool server from Settings: a real program and a real web server, both fakes of our own. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import './helpers/fake-page.mjs';
import { testToolServer, ToolTests } from '../runtime/main/brain/tool-server-test.js';
import { createToolServers } from '../runtime/main/brain/tool-servers.js';
import { testText } from '../runtime/renderer/components/settings/tool-servers.js';

const FAKE = fileURLToPath(new URL('./helpers/fake-tool-server.mjs', import.meta.url));
const KEY = 'hunter2-very-secret';
const deps = { version: '0', env: process.env, folder: os.tmpdir(), hide: (text) => text, debugLog() { } };
const program = (args, values = {}) => ({ name: 'mine', transport: 'local', target: process.execPath, args, values });
const script = (code) => program(['-e', code]);
const never = new AbortController().signal;

/** Answers each method with what `answers` has for it, as JSON or as events. */
async function startWeb(t, answers, { asEvents = false, onRequest = () => false } = {}) {
    const seen = [];
    const server = http.createServer(async (request, response) => {
        let body = '';
        for await (const chunk of request) body += chunk;
        const message = body ? JSON.parse(body) : {};
        seen.push({ method: request.method, call: message.method, headers: request.headers });
        if (onRequest(request, response)) return;
        if (message.id === undefined) { response.writeHead(202).end(); return; }
        const text = JSON.stringify({ jsonrpc: '2.0', id: message.id, ...answers[message.method](message.params) });
        response.writeHead(200, { 'Content-Type': asEvents ? 'text/event-stream; charset=utf-8' : 'application/json', 'Mcp-Session-Id': 's1' });
        response.end(asEvents ? `: hello\n\ndata: {"jsonrpc":"2.0","method":"notifications/message"}\n\nevent: message\ndata: ${text}\n\n` : text);
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => { server.closeAllConnections(); server.close(); });
    return { seen, server: { name: 'web', transport: 'http', target: `http://127.0.0.1:${server.address().port}/mcp`, args: [], values: { Authorization: `Bearer ${KEY}` } } };
}
const hello = () => ({ result: { protocolVersion: '2025-03-26', capabilities: { tools: {} } } });

test('a program is started, asked for its tools, and stopped', async () => {
    assert.deepEqual(await testToolServer(program([FAKE]), deps, never), ['report']);
});

test('a program that fails says why, without its key', async () => {
    const broken = program(['-e', 'console.error("bad key " + process.env.API_KEY); process.exit(3)'], { API_KEY: KEY });
    await assert.rejects(testToolServer(broken, deps, never), (err) => /^mine stopped before it answered \(code 3\): bad key \(secret\)$/.test(err.message));
    await assert.rejects(testToolServer({ ...program([]), target: path.join(os.tmpdir(), 'not-here.exe') }, deps, never), /mine could not start/);
});

test('a silent program is stopped after its time, and when the user stops the test', async () => {
    const silent = script('process.stdin.resume(); process.stdin.on("end", () => process.exit())');
    await assert.rejects(testToolServer(silent, { ...deps, timeoutMs: 300 }, never), /gave no answer/);
    const stop = new AbortController();
    setTimeout(() => stop.abort(new Error('stopped')), 200);
    await assert.rejects(testToolServer(silent, deps, stop.signal), /^Error: stopped$/);
});

for (const asEvents of [false, true]) {
    test(`a web server answers with ${asEvents ? 'events' : 'JSON'}, on more than one page`, async (t) => {
        const { server, seen } = await startWeb(t, {
            initialize: hello,
            'tools/list': ({ cursor }) => ({ result: cursor ? { tools: [{ name: 'b' }, { name: 7 }] } : { tools: [{ name: 'a' }], nextCursor: 'more' } })
        }, { asEvents });
        assert.deepEqual(await testToolServer(server, deps, never), ['a', 'b']);
        assert.deepEqual(seen.map(({ method, call }) => call ?? method), ['initialize', 'notifications/initialized', 'tools/list', 'tools/list', 'DELETE']);
        assert.ok(seen.every(({ headers }) => headers.authorization === `Bearer ${KEY}`));
        assert.deepEqual([seen[0], seen[2]].map(({ headers }) => [headers['mcp-session-id'], headers['mcp-protocol-version']]), [[undefined, undefined], ['s1', '2025-03-26']]);
    });
}

test('a web server without tools, with an error, or with something else', async (t) => {
    const run = async (answers, options) => testToolServer((await startWeb(t, answers, options)).server, deps, never);
    assert.deepEqual(await run({ initialize: () => ({ result: { protocolVersion: '1', capabilities: {} } }) }), []);
    await assert.rejects(run({ initialize: () => ({ error: { message: `no Bearer ${KEY}` } }) }), (err) => err.message === 'web: no (secret)');
    await assert.rejects(run({ initialize: () => ({}) }), /did not answer like a tool server/);
    const status = (code, headers = {}) => ({ onRequest: (_request, response) => { response.writeHead(code, headers).end('x'); return true; } });
    await assert.rejects(run({}, status(401)), /did not accept DRAM \(401\)/);
    await assert.rejects(run({}, status(404)), /error \(404\)/);
    await assert.rejects(run({}, status(200)), /did not answer like a tool server/);
    const other = await startWeb(t, {});
    await assert.rejects(run({}, status(307, { Location: other.server.target })), /on to another address/);
    assert.equal(other.seen.length, 0, 'the key did not go there');
    await assert.rejects(testToolServer({ ...other.server, target: 'http://127.0.0.1:1/' }, deps, never), /could not reach web/);
});

/** Over SSE: the answers come on the connection that stays open. `endpoint` is what the server says first. */
async function startEvents(t, answers, { endpoint = '/messages?session=1', after } = {}) {
    const seen = [];
    let stream;
    const server = http.createServer(async (request, response) => {
        let body = '';
        for await (const chunk of request) body += chunk;
        const message = body ? JSON.parse(body) : {};
        seen.push({ method: request.method, url: request.url, call: message.method, key: request.headers.authorization });
        if (request.method === 'GET') {
            stream = response;
            response.writeHead(200, { 'Content-Type': 'text/event-stream' });
            response.write(`: hi\r\nevent: endpoint\r\ndata: ${endpoint}\r\n\r\n`);
            return;
        }
        response.writeHead(202).end('Accepted');
        if (after === message.method) return void stream.end();
        if (message.id === undefined) return;
        const answer = answers[message.method](message.params);
        if (!answer) return;
        stream.write('event: message\ndata: {"jsonrpc":"2.0","method":"notifications/message"}\n\n');
        stream.write(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: message.id, ...answer })}\n\n`);
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => { server.closeAllConnections(); server.close(); });
    return { seen, server: { name: 'old', transport: 'sse', target: `http://127.0.0.1:${server.address().port}/sse`, args: [], values: { Authorization: `Bearer ${KEY}` } } };
}

test('a server over SSE is asked on one address, and answers on the other', async (t) => {
    const { server, seen } = await startEvents(t, {
        initialize: hello, 'tools/list': ({ cursor }) => ({ result: cursor ? { tools: [{ name: 'b' }] } : { tools: [{ name: 'a' }], nextCursor: 'more' } })
    });
    assert.deepEqual(await testToolServer(server, deps, never), ['a', 'b']);
    assert.deepEqual(seen.map(({ method, url, call }) => call ?? `${method} ${url}`), ['GET /sse', 'initialize', 'notifications/initialized', 'tools/list', 'tools/list']);
    assert.ok(seen.slice(1).every(({ url }) => url === '/messages?session=1') && seen.every(({ key }) => key === `Bearer ${KEY}`));
});

test('a server over SSE that fails says why, and its key goes nowhere else', async (t) => {
    const other = await startWeb(t, {});
    const away = await startEvents(t, {}, { endpoint: other.server.target });
    await assert.rejects(testToolServer(away.server, deps, never), /on to another address/);
    assert.equal(other.seen.length, 0, 'the key did not go there');
    const wrong = await startEvents(t, { initialize: () => ({ error: { message: `no Bearer ${KEY}` } }) });
    await assert.rejects(testToolServer(wrong.server, deps, never), (err) => err.message === 'old: no (secret)');
    const gone = await startEvents(t, {}, { after: 'initialize' });
    await assert.rejects(testToolServer(gone.server, deps, never), /old closed the connection before it answered/);
    const plain = await startWeb(t, {}, { onRequest: (_request, response) => { response.writeHead(200, { 'Content-Type': 'text/html' }).end('hi'); return true; } });
    await assert.rejects(testToolServer({ ...plain.server, transport: 'sse' }, deps, never), /did not answer like a tool server over SSE/);
    const silent = await startEvents(t, { initialize: () => null });
    const stop = new AbortController();
    setTimeout(() => stop.abort(new Error('stopped')), 100);
    await assert.rejects(testToolServer(silent.server, deps, stop.signal), /^Error: stopped$/);
});

test('a test asks first, and approves nothing', async (t) => {
    const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'dram-tool-test-'));
    t.after(() => fs.rm(folder, { recursive: true, force: true }));
    const file = path.join(folder, 'mcp.json');
    await fs.writeFile(file, JSON.stringify({ mcpServers: {
        mine: { command: 'node', args: [FAKE], env: { FAKE_KEY: '${secret:K}' } }, old: { type: 'sse', url: 'https://x.example' }, off: { command: 'node', disabled: true }, gone: { command: 'gone' }
    } }));
    const values = {};
    let secret = null;
    const askedFor = [];
    const servers = createToolServers({
        file, stateManager: { get: (key) => values[key], set: async (key, value) => { values[key] = value; } },
        findProgram: async (command) => (command === 'node' ? process.execPath : null),
        secrets: { get: () => null, ask: async (_name, _server, chatId) => { askedFor.push(chatId); return secret; } }
    });
    let answer = 'no';
    const asked = [];
    const tests = new ToolTests(servers, async (question) => { asked.push(question); return answer; }, deps);
    assert.equal(await tests.run('mine'), null);
    assert.match(asked[0].message, /no agent gets it by this/);
    assert.ok(asked[0].detail.includes(FAKE.split(path.sep).pop()));
    answer = 'use';
    await assert.rejects(tests.run('mine'), /did not test "mine": the secret K is not saved/);
    secret = KEY;
    assert.deepEqual(await tests.run('mine'), ['report']);
    assert.deepEqual(askedFor, [null, null], 'no chat is part of a test');
    const list = (await servers.describe()).servers;
    assert.deepEqual(list.map(({ name, state, can }) => [name, state, can.includes('test')]), [['mine', 'new', true], ['old', 'new', true], ['gone', 'unusable', false], ['off', 'off', false]]);

    await servers.choose({ id: 'one', agentName: 'A', isNew: true, accepts: {} }, async () => 'use', never);
    asked.length = 0;
    await tests.run('mine');
    assert.equal(asked.length, 0, 'an approved server needs no question');
    for (const [name, reason] of [['off', /turned off/], ['gone', /could not find the program/], ['none', /not in the list/]]) await assert.rejects(tests.run(name), reason);
});

test('a test that is stopped gives nothing, and there is one for each server', async () => {
    const silent = script('process.stdin.resume(); process.stdin.on("end", () => process.exit())');
    const tests = new ToolTests({ readyForTest: async () => silent }, async () => null, deps);
    const run = tests.run('mine');
    await assert.rejects(tests.run('mine'), /already/);
    setTimeout(() => tests.stopAll(), 200);
    assert.equal(await run, null);
    tests.stop('mine');
});

test('the words of a test', () => {
    assert.deepEqual([[], ['a'], ['a', 'b']].map(testText), ['It works, but it has no tools.', 'It works. One tool: a', 'It works. 2 tools: a, b']);
});
