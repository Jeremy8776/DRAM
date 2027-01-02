/**
 * The one list of tool servers: reading it, asking about it, and giving it to an agent.
 * A real file in a temporary folder and a fake agent. The user's own list is never read.
 */
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { parseToolServers } from '../runtime/main/brain/tool-server-list.js';
import { createToolServers } from '../runtime/main/brain/tool-servers.js';
import { AcpBackend } from '../runtime/main/engine/backends/acp-backend.js';
import { findProgram } from '../runtime/main/engine/backends/acp-process.js';
import { OpenClawBackend } from '../runtime/main/engine/backends/openclaw-backend.js';

const AGENT = fileURLToPath(new URL('./helpers/fake-acp-agent.mjs', import.meta.url));
const TOOLS = fileURLToPath(new URL('./helpers/fake-tool-server.mjs', import.meta.url));
const SECRET = 'hunter2-very-secret';
const HTTP = { loadSession: true, mcpCapabilities: { http: true } };
const local = (extra = {}) => ({ command: process.execPath, args: [TOOLS, 'one'], ...extra });
const web = (extra = {}) => ({ type: 'http', url: 'https://tools.example/mcp', ...extra });

/** DRAM with one fake agent. `start` is a new launch: the same saved data, and nothing else. */
async function setup(t, { servers, secrets = {}, options = {}, answer = 'use', typed = null } = {}) {
    const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'dram-tools-'));
    const backends = [];
    t.after(async () => {
        await Promise.all(backends.map((backend) => backend.shutdown()));
        await fs.rm(folder, { recursive: true, force: true });
    });
    const file = path.join(folder, 'mcp.json');
    const write = (value) => fs.writeFile(file, typeof value === 'string' ? value : JSON.stringify({ mcpServers: value }));
    if (servers) await write(servers);

    const app = { file, write, answer, typed, secrets, values: {}, questions: [], log: [], asked: [] };
    const stateManager = { get: (key) => app.values[key], set: async (key, value) => { app.values[key] = value; } };
    const sessions = {};

    app.start = () => {
        const bus = new EventEmitter();
        const sent = [];
        const backend = new AcpBackend({ id: 'fake', name: 'Fake', command: process.execPath, args: [AGENT] }, {
            send: (_channel, data) => { sent.push(data); bus.emit('sent'); },
            askUser: async (question, signal) => {
                app.questions.push(question);
                return typeof app.answer === 'function' ? app.answer(signal) : app.answer;
            },
            getStartFolder: async () => os.tmpdir(),
            getWorkingFolder: async () => folder,
            folderGuard: { allow: async () => true },
            toolServers: createToolServers({
                file,
                stateManager,
                findProgram: (command) => findProgram(command, process.env),
                secrets: {
                    get: (name) => app.secrets[name] ?? null,
                    ask: async (name) => { app.asked.push(name); if (app.typed) app.secrets[name] = app.typed; return app.typed; }
                }
            }),
            savedSessions: { get: (key) => sessions[key] ?? null, set: async (key, id) => { sessions[key] = id; } },
            nameChat: () => { },
            env: { ...process.env, FAKE_ACP: JSON.stringify(options) },
            version: '0.0.0',
            debugLog: (...args) => app.log.push(args.join(' '))
        });
        backends.push(backend);
        let runs = 0;
        const request = (method, params) => backend.executeRequest({ method, params }, () => { });
        const chat = async (message, sessionKey = 'main') => {
            const runId = `r${++runs}`;
            const isEnd = ({ event, payload }) => event === 'chat' && payload.runId === runId && payload.state !== 'delta';
            await request('chat.send', { sessionKey, message, idempotencyKey: runId });
            while (!sent.some(isEnd)) await once(bus, 'sent', { signal: AbortSignal.timeout(20_000) });
            const { payload } = sent.find(isEnd);
            return payload.errorMessage ?? payload.message?.content[0].text ?? '';
        };
        const notes = () => sent.filter(({ payload }) => payload?.stream === 'note').map(({ payload }) => payload.data.text);
        return { backend, chat, notes, request, sent, given: async (sessionKey) => {
            const coded = await chat('tools-coded', sessionKey);
            return JSON.parse(Buffer.from(coded, 'base64').toString());
        } };
    };
    return app;
}

test('a list is read entry by entry, and a bad one does not stop the others', () => {
    const { servers, leftOut } = parseToolServers(`\uFEFF${JSON.stringify({
        mcpServers: {
            files: { command: 'npx', args: ['-y', 'files'], env: { KEY: '${secret:FILES_KEY}' } },
            plain: { command: 'tool' },
            web: { url: 'https://a.example/mcp' },
            stream: { type: 'streamable-http', url: 'https://b.example/mcp', headers: { Authorization: 'Bearer ${secret:B}' } },
            old: { type: 'sse', url: 'http://127.0.0.1:9000/sse' },
            off: { command: 'tool', disabled: true },
            'no command': {}, type: { type: 'pigeon' }, cwd: { command: 'x', cwd: '/w' }, number: { command: 'x', env: { PORT: 80 } },
            arg: { command: 'x', args: ['${secret:A}'] }, address: { url: 'https://a.example/?k=${secret:A}' }, file: { url: 'file:///etc/passwd' },
            badSecret: { command: 'x', env: { A: '${secret:a b}' } }, lines: { url: 'https://a.example', headers: { A: 'x\r\nB: y' } },
            'hid\u202Eden': { command: 'x' }
        }
    })}`);
    assert.deepEqual(servers.map(({ name, transport }) => [name, transport]),
        [['files', 'local'], ['plain', 'local'], ['web', 'http'], ['stream', 'http'], ['old', 'sse']]);
    assert.deepEqual(servers[1], { name: 'plain', transport: 'local', command: 'tool', args: [], url: '', values: {} });
    assert.deepEqual(leftOut.map(({ name }) => name),
        ['no command', 'type', 'cwd', 'number', 'arg', 'address', 'file', 'badSecret', 'lines', 'hid\u202Eden']);
    assert.match(leftOut[3].why, /"PORT" in "env" must be text/);
    assert.deepEqual(parseToolServers('{}'), { servers: [], leftOut: [], off: [] });
    assert.deepEqual(parseToolServers('{"mcpServers":{"x":{"disabled":true,"env":{"A":"${secret:B}"}}}}').off, [{ name: 'x', secrets: ['B'], isRight: false }]);
});

test('a mistake in the file is described without quoting the file', () => {
    for (const text of [`{"mcpServers": {"a": {"env": {"K": ${SECRET}}}}}`, `{ "K": "${SECRET}",\n}`, SECRET, '', '[]', '{"mcpServers": []}']) {
        assert.throws(() => parseToolServers(text), (err) => !err.message.includes(SECRET.slice(0, 6)) && /is not valid JSON|has no "mcpServers"/.test(err.message));
    }
    assert.throws(() => parseToolServers('{\n"a": 1,\n}'), /Look at line 3/);
});

test('a local server is shown, approved once, and given in the form of ACP v1', async (t) => {
    const app = await setup(t, { servers: { files: local({ env: { FAKE_KEY: '${secret:FILES_KEY}', MODE: 'fast' } }) }, secrets: { FILES_KEY: SECRET } });
    const { given, chat, notes } = app.start();
    assert.deepEqual(await given(), [{
        name: 'files', command: process.execPath, args: [TOOLS, 'one'], env: [{ name: 'FAKE_KEY', value: SECRET }, { name: 'MODE', value: 'fast' }]
    }]);
    assert.match(await chat('tools'), /"FAKE_KEY","value":"\(secret\)"/, 'an agent that says the secret is not heard');
    assert.equal(await chat('use-tools'), `started with [one], key: ${SECRET.length} characters`);
    await given('second chat');
    assert.equal(app.questions.length, 1);
    const [question] = app.questions;
    assert.equal(question.sessionKey, 'main');
    assert.equal(question.detail, `Program: ${process.execPath}\nArgument 1: ${TOOLS}\nArgument 2: one\nVariable FAKE_KEY: \${secret:FILES_KEY}\nVariable MODE: fast`);
    assert.deepEqual(question.choices.map(({ tone }) => tone), ['no', 'yes']);
    assert.deepEqual(notes(), []);
});

test('a bare program name is given as a full path', async (t) => {
    const app = await setup(t, { servers: { a: { command: path.basename(process.execPath, '.exe') }, b: { command: 'dram-no-such-program' } } });
    const { given, notes } = app.start();
    const [server, ...others] = await given();
    assert.ok(path.isAbsolute(server.command));
    assert.deepEqual(others, []);
    assert.match(app.questions[0].detail, new RegExp(`^Program: ${server.command.replace(/[\\.()+]/g, '\\$&')}`));
    assert.match(notes()[0], /"b" is left out of this chat: DRAM could not find the program "dram-no-such-program"/);
});

test('web servers go only to an agent that can use them, and the chat says which one is left out', async (t) => {
    const servers = { api: web({ headers: { Authorization: 'Bearer ${secret:API}' } }), old: { type: 'sse', url: 'https://old.example/sse' }, files: local() };
    const able = await setup(t, { servers, secrets: { API: SECRET }, options: { capabilities: HTTP } });
    const first = able.start();
    const given = await first.given();
    assert.deepEqual(given[0], { type: 'http', name: 'api', url: 'https://tools.example/mcp', headers: [{ name: 'Authorization', value: `Bearer ${SECRET}` }] });
    assert.deepEqual(given.map(({ name }) => name), ['api', 'files']);
    assert.deepEqual(first.notes(), ['The tool server "old" is left out of this chat: Fake cannot use tool servers over sse.']);

    const unable = await setup(t, { servers });
    const second = unable.start();
    assert.deepEqual((await second.given()).map(({ name }) => name), ['files']);
    assert.equal(second.notes().length, 2);
    assert.equal(unable.questions.length, 1, 'nothing is asked about a server that cannot be used');
});

test('a missing secret is asked for once, and without it the server is left out', async (t) => {
    const app = await setup(t, { servers: { a: local({ env: { A: '${secret:KEY_A}-${secret:KEY_A}' } }), b: local() } });
    const { given, notes } = app.start();
    assert.deepEqual((await given()).map(({ name }) => name), ['b']);
    assert.deepEqual(app.asked, ['KEY_A']);
    assert.deepEqual(notes(), ['The tool server "a" is left out of this chat: the secret KEY_A is not saved in DRAM.']);
    app.typed = SECRET;
    assert.deepEqual((await given('two'))[0].env, [{ name: 'A', value: `${SECRET}-${SECRET}` }]);
    await given('three');
    assert.equal(app.asked.length, 2);
});

test('any change to an approved entry asks again, and a new order does not', async (t) => {
    const env = { A: '1', B: '2' };
    const app = await setup(t, { servers: { files: local({ env }) }, options: { capabilities: HTTP } });
    const { given } = app.start();
    let chats = 0;
    const asks = async (entry) => {
        const before = app.questions.length;
        await app.write({ files: entry });
        await given(`chat ${++chats}`);
        return app.questions.slice(before);
    };
    assert.equal((await asks(local({ env })))[0].title, 'Use this tool server?');
    assert.equal((await asks(local({ env: { B: '2', A: '1' } }))).length, 0);
    const changes = [local({ env, args: [TOOLS, 'two'] }), local({ env: { A: '1' } }), local({ env: { A: '1', NODE_OPTIONS: '--x' } }), local({ env: { A: '1', NODE_OPTIONS: '--y' } }),
        web(), web({ url: 'https://other.example/mcp' }), web({ url: 'https://other.example/mcp', headers: { 'X-A': '1' } })];
    for (const change of changes) {
        const questions = await asks(change);
        assert.deepEqual(questions.map(({ title }) => title), ['This tool server changed. Use it?'], JSON.stringify(change));
        assert.equal((await asks(change)).length, 0);
    }
});

test('a refused server is left out, and the next chat asks again', async (t) => {
    const app = await setup(t, { servers: { files: local() }, answer: 'no' });
    const { given, notes } = app.start();
    assert.deepEqual(await given(), []);
    assert.match(notes()[0], /"files" is left out of this chat: you did not choose to use it/);
    app.answer = async () => { throw new Error('UI not available'); };
    assert.deepEqual(await given('two'), []);
    assert.equal(app.questions.length, 2);
    assert.equal(app.values.toolApprovals, undefined);
});

test('stopping while a question is open opens nothing and approves nothing', async (t) => {
    const app = await setup(t, { servers: { files: local() } });
    const { chat, request, given } = app.start();
    app.answer = (signal) => new Promise((resolve) => {
        signal.addEventListener('abort', () => resolve('use'));
        void request('chat.abort', { sessionKey: 'main' });
    });
    assert.equal(await chat('tools'), '');
    assert.equal(app.values.toolApprovals, undefined);
    app.answer = 'use';
    assert.equal((await given()).length, 1);
});

test('a file with a mistake keeps the last good list and says so once, and a mended one says nothing', async (t) => {
    const app = await setup(t, { servers: { files: local() } });
    const { given, notes } = app.start();
    await given();
    await app.write(`{ "mcpServers": { "files": { "env": { "K": "${SECRET}" } },\n } }`);
    await given();
    await given();
    assert.equal(notes().length, 1);
    assert.match(notes()[0], /mcp\.json, is not valid JSON\. Look at line 2\. DRAM goes on with the last list that was right\.$/);
    assert.deepEqual((await given('two')).map(({ name }) => name), ['files']);
    assert.equal(notes().length, 2);
    await app.write({ files: local() });
    await given();
    assert.equal(notes().length, 2);

    await app.write('{');
    const launched = app.start();
    assert.deepEqual(await launched.given('three'), []);
    assert.match(launched.notes()[0], /DRAM uses no tool servers until it is right\.$/);
});

test('an open chat keeps its servers, and hears once that the list changed', async (t) => {
    const app = await setup(t, { servers: { files: local() } });
    const { given, notes } = app.start();
    await given();
    await app.write({});
    assert.equal((await given()).length, 1);
    await given();
    assert.deepEqual(notes(), ['The list of tool servers changed. This chat keeps the ones that it opened with. New chats get the new list.']);
    assert.deepEqual(await given('two'), []);
});

for (const capabilities of [{ loadSession: true }, { sessionCapabilities: { resume: {} } }]) {
    test(`a chat that opens again gets the list, and hears once what is gone (${Object.keys(capabilities)[0]})`, async (t) => {
        const app = await setup(t, { servers: { files: local(), api: web() }, options: { capabilities } });
        const first = app.start();
        assert.equal((await first.given()).length, 1);
        assert.equal(first.notes().length, 1);
        await first.backend.shutdown();

        const second = app.start();
        assert.equal((await second.given()).length, 1);
        assert.deepEqual(second.notes(), [], 'the same remark is not made twice');
        await second.backend.shutdown();

        await app.write({});
        const third = app.start();
        assert.deepEqual(await third.given(), []);
        assert.match(third.notes()[0], /^This chat had "files" before\. Some agents keep a tool server/);
        assert.equal(third.notes().length, 1);
        await third.backend.shutdown();
        const fourth = app.start();
        await fourth.given();
        assert.deepEqual(fourth.notes(), []);
    });
}

test('without a file there are no servers, no questions and no remarks', async (t) => {
    const app = await setup(t);
    const { given, notes } = app.start();
    assert.deepEqual(await given(), []);
    assert.deepEqual([notes(), app.questions, app.values], [[], [], {}]);
});

test('no secret reaches the file, a question, a remark, an error, the log or the saved data', async (t) => {
    const env = { FAKE_KEY: '${secret:KEY}', API_TOKEN: 'plain-text-token-123', DATABASE: 'postgres://me:plain-password@db' };
    const app = await setup(t, { servers: { files: local({ env }) }, secrets: { KEY: SECRET }, options: { blabs: true } });
    const before = await fs.readFile(app.file, 'utf8');
    const { chat, sent } = app.start();
    const error = await chat('hello');
    assert.match(error, /Cannot use .*\(secret\)/);
    const seen = JSON.stringify([sent, app.questions, app.log, app.values]);
    for (const secret of [SECRET]) assert.ok(!seen.includes(secret));
    for (const plain of ['plain-text-token-123', 'plain-password']) assert.ok(!JSON.stringify([app.questions, app.log, app.values]).includes(plain));
    assert.match(app.questions[0].detail, /Variable API_TOKEN: \(not shown here/);
    assert.equal(await fs.readFile(app.file, 'utf8'), before);
});

test('text in an entry cannot look like another line of the question', async (t) => {
    const app = await setup(t, { servers: { files: local({ args: [TOOLS, 'a\nProgram: safe.exe', 'b\u202Ec'] }) } });
    await app.start().given();
    const lines = app.questions[0].detail.split('\n');
    assert.equal(lines.length, 4);
    assert.equal(lines[2], 'Argument 2: a\\u000aProgram: safe.exe');
    assert.equal(lines[3], 'Argument 3: b\\u202ec');
});

test('an engine says whether it gets the list or keeps its own tools', async (t) => {
    const { backend } = (await setup(t)).start();
    assert.equal(backend.getCapabilities().tools, 'shared');
    assert.equal(new OpenClawBackend({}, () => { }).getCapabilities().tools, 'own');
});
