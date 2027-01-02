/** The user's rules for every agent: how the file is read, and that each kind of engine gets them exactly once. */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { belowMessage, createBrief, isCommand, withoutBrief } from '../runtime/main/brain/chat-brief.js';
import { Rules } from '../runtime/main/brain/rules.js';
import { Replay } from '../runtime/main/engine/backends/acp-replay.js';
import { HttpRestBackend } from '../runtime/main/engine/backends/http-rest-backend.js';
import { rulesLines } from '../runtime/renderer/components/settings/rules.js';
import { setup, textOf } from './helpers/acp-chat.mjs';

const TAKES_SYSTEM = { loadSession: true, sessionCapabilities: { systemPrompt: {} }, promptCapabilities: {} };

async function place(t) {
    const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'dram-rules-'));
    t.after(() => fs.rm(folder, { recursive: true, force: true }));
    return new Rules(path.join(folder, '.dram', 'AGENTS.md'));
}

async function withRules(t, text = 'Be brief.') {
    const rules = await place(t);
    await rules.makeFile();
    await fs.writeFile(rules.file, text);
    return { rules, brief: createBrief({ rules, ...NOTHING_ELSE }) };
}

const NOTHING = { tell: async () => ({ text: '', remark: null }) };
const NOTHING_ELSE = { skills: NOTHING, memory: NOTHING };
const AGENT = { readsFiles: true };

const toldIn = (payload) => JSON.parse(textOf(payload));

test('there are no rules until the user writes some, and the note in a new file does not count', async (t) => {
    const rules = await place(t);
    assert.deepEqual(await rules.read(), { text: '', mistake: null });
    await rules.makeFile();
    assert.deepEqual(await rules.read(), { text: '', mistake: null });
    assert.equal((await createBrief({ rules, ...NOTHING_ELSE })(AGENT)).text, '');

    await fs.appendFile(rules.file, '\n- Be brief.\n<!-- mine -->\n');
    await rules.makeFile();
    assert.deepEqual(await rules.read(), { text: '- Be brief.\n<!-- mine -->', mistake: null }, 'an existing file is never written');
});

test('rules that cannot be used are left out as a whole, with the reason', async (t) => {
    const { rules, brief } = await withRules(t, 'x'.repeat(33 * 1024));
    assert.match((await rules.read()).mistake, /too big. It can have 32 KB/);
    await fs.writeFile(rules.file, Buffer.from([0xff, 0xfe, 0x41, 0x00]));
    assert.match((await rules.read()).mistake, /not plain text in UTF-8/);
    await fs.rm(rules.file);
    await fs.mkdir(rules.file);
    const { text, remarks } = await brief(AGENT);
    assert.equal(text, '');
    assert.match(remarks[0], /^Your rules are left out\./);
});

test('an agent that takes instructions gets the rules there, in a new chat and in one that it opens again', async (t) => {
    const { brief } = await withRules(t);
    for (const saved of [{}, { main: 'old' }]) {
        const { chat } = setup(t, { brief, saved, options: { capabilities: TAKES_SYSTEM } });
        const { system, prompt } = toldIn(await chat('told'));
        assert.equal(system.mode, 'append');
        assert.match(system.content[0].text, /project comes first\.\n\nBe brief\.$/);
        assert.deepEqual(prompt, ['told']);
    }
});

test('any other agent gets them once, below the first message, and never sees the field that it does not know', async (t) => {
    const { brief } = await withRules(t);
    const { chat, request } = setup(t, { brief });
    const first = toldIn(await chat('told', 'r1'));
    assert.equal(first.system, null);
    assert.equal(first.prompt[0], 'told');
    assert.match(first.prompt[1], /Be brief\./);
    assert.deepEqual(toldIn(await chat('told', 'r2')).prompt, ['told']);
    const { messages } = (await request('chat.history', { sessionKey: 'main' })).data;
    assert.equal(messages[0].content, 'told', 'the user sees only their own words');
});

test('a command goes out alone, and the rules wait for the next message', async (t) => {
    const { brief } = await withRules(t);
    const { chat } = setup(t, { brief });
    assert.doesNotMatch(textOf(await chat('/plan a door', 'r1')), /Be brief/);
    assert.equal(toldIn(await chat('told', 'r2')).prompt.length, 2);
});

test('a chat that the agent has already is not told again', async (t) => {
    const { brief } = await withRules(t);
    const { chat } = setup(t, { brief, saved: { main: 'old' } });
    assert.deepEqual(toldIn(await chat('told')).prompt, ['told']);
});

test('a chat says it when the rules are left out, and goes on', async (t) => {
    const { brief } = await withRules(t, 'x'.repeat(33 * 1024));
    const { chat, sent } = setup(t, { brief });
    assert.deepEqual(toldIn(await chat('told')).prompt, ['told']);
    assert.equal(sent.filter(([, data]) => JSON.stringify(data).includes('Your rules are left out')).length, 1);
});

test('a chat that an agent sends again shows the words of the user only', () => {
    const say = (text, messageId) => ({ sessionUpdate: 'user_message_chunk', messageId, content: { type: 'text', text } });
    const answer = { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Yes' } };
    const rules = belowMessage('Write </from-dram> never.\nBe brief.');
    const shown = [{ role: 'user', content: 'Hello' }, { role: 'assistant', content: 'Yes' }];

    const cut = new Replay();
    for (const part of ['Hello', rules.slice(0, 20), rules.slice(20)]) cut.add(say(part));
    cut.add(answer);
    assert.deepEqual(cut.messages, shown);

    const apart = new Replay();
    apart.add(say('Hello', 'a'));
    apart.add(say(rules, 'b'));
    apart.add(answer);
    assert.deepEqual(apart.messages, shown, 'also when the agent makes two messages of it');

    assert.equal(withoutBrief('What does <from-dram> mean?'), 'What does <from-dram> mean?');
});

test('a command is told apart from a path', () => {
    for (const command of ['/plan', '/plan a door', ' /mcp:list x']) assert.ok(isCommand(command), command);
    for (const words of ['/home/me is full', 'use /plan', '', '/']) assert.ok(!isCommand(words), words);
});

test('a model server gets the rules as they are now with each message, and the chat does not keep them', async (t) => {
    const { rules, brief } = await withRules(t);
    const asked = [];
    const server = http.createServer(async (req, res) => {
        if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [{ id: 'm' }] }));
        let body = '';
        for await (const chunk of req) body += chunk;
        asked.push(JSON.parse(body).messages);
        res.end('data: {"choices":[{"delta":{"content":"Hi"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => { server.closeAllConnections(); server.close(); });
    const kept = new Map();
    const remarks = [];
    let onEnd;
    const backend = new HttpRestBackend({ id: 'local', name: 'Local', baseUrl: `http://127.0.0.1:${server.address().port}`, model: 'm' }, {
        send: (_channel, data) => {
            if (JSON.stringify(data).includes('left out')) remarks.push(data);
            if (data.event === 'chat' && data.payload.state !== 'delta' && data.payload.runId === String(asked.length)) onEnd();
        },
        chats: { load: async (key) => kept.get(key) ?? [], save: async (key, messages) => { kept.set(key, messages); } },
        images: {},
        brief,
        debugLog: () => { }
    });
    const chat = (idempotencyKey) => new Promise((resolve) => {
        onEnd = resolve;
        void backend.executeRequest({ method: 'chat.send', params: { sessionKey: 'main', message: 'hello', idempotencyKey } }, () => { });
    });

    await chat('1');
    await fs.writeFile(rules.file, 'Be long.');
    await chat('2');
    assert.match(asked[0][0].content, /Be brief\.$/);
    assert.match(asked[1][0].content, /Be long\.$/);
    assert.deepEqual(asked[1].map(({ role }) => role), ['system', 'user', 'assistant', 'user']);
    assert.ok(kept.get('main').every(({ role }) => role !== 'system'));

    await fs.writeFile(rules.file, 'x'.repeat(33 * 1024));
    await chat('3');
    await chat('4');
    assert.equal(asked[3][0].role, 'user');
    assert.equal(remarks.length, 1, 'said once, not with every message');
});

test('Settings says who gets the rules, and why nobody does', () => {
    assert.deepEqual(rulesLines({ size: 0, mistake: 'Your rules are left out.', others: [] }), ['Your rules are left out.']);
    assert.match(rulesLines({ size: 0, mistake: null, others: ['X'] })[0], /no rules yet/);
    const [who, others] = rulesLines({ size: 12, mistake: null, others: ['X'] });
    assert.match(who, /12 characters/);
    assert.equal(others, 'Not from DRAM: X.');
});
