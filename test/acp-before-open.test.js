/** An agent's controls before the agent has opened the chat, against a fake agent: real processes, no model and no network. */
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { AgentMemory } from '../runtime/main/engine/backends/agent-memory.js';
import { setup, textOf } from './helpers/acp-chat.mjs';

/** DRAM starts again with each `start`, and `file` and the saved sessions stay. */
async function makePlace(t) {
    const folder = await mkdtemp(path.join(tmpdir(), 'dram-memory-'));
    const quits = [];
    // The agent writes in the folder until it stops.
    t.after(async () => {
        await Promise.all(quits.map((quit) => quit()));
        await rm(folder, { recursive: true, force: true });
    });
    const file = path.join(folder, 'agent-memory', 'fake.json');
    const log = path.join(folder, 'log.txt');
    const saved = {};
    const start = async (options = {}) => {
        const memory = new AgentMemory(file);
        const agent = setup(t, { saved, memory, options: { info: true, modes: true, log, ...options } });
        const info = async (sessionKey = 'main') => (await agent.request('chat.info', { sessionKey })).data.info;
        const set = (optionId, value, sessionKey = 'main') => agent.request('chat.setOption', { sessionKey, optionId, value });
        const notes = () => agent.sent.map(([, data]) => data).filter(({ payload }) => payload?.stream === 'note').map(({ payload }) => payload.data.text);
        const quit = async () => { await memory.saved(); await agent.backend.shutdown(); };
        quits.push(quit);
        /** The requests since the last call, without the start. */
        const methods = async () => {
            const all = (await readFile(log, 'utf8').catch(() => '')).split('\n').map((line) => line.split(' ')[1]).filter((name) => name && name !== 'initialize' && name !== 'undefined');
            await writeFile(log, '');
            return all;
        };
        return { ...agent, info, set, notes, quit, methods };
    };
    return { file, saved, start };
}
const valuesOf = ({ options }) => Object.fromEntries(options.map(({ id, value }) => [id, value]));

test('nothing is shown for an agent that never opened a chat', async (t) => {
    const { start } = await makePlace(t);
    const { backend, info, set } = await start();
    assert.equal(await info(), null);
    await assert.rejects(set('model', 'large'), /has not opened this chat yet/);
    assert.equal(backend.isConnected(), false);
});

test('a new chat shows the controls from the last time, and a pick is set before the first message goes out', async (t) => {
    const { start } = await makePlace(t);
    const first = await start();
    await first.chat('hello');
    await first.quit();

    const { backend, info, set, chat, methods, notes, infos } = await start();
    await methods();
    const before = await info('new');
    assert.deepEqual([before.isOpen, before.images, before.context, before.commands.length], [false, true, null, 2]);
    assert.deepEqual(valuesOf(before), { model: 'small', level: 'off', ask: true, mode: 'careful' });
    await assert.rejects(set('model', 'huge', 'new'), /does not offer this value/);
    const { data } = await set('model', 'large', 'new');
    assert.deepEqual([data.info.model.name, data.info.isOpen], ['LARGE', false]);
    assert.equal(backend.isConnected(), false, 'none of this starts the agent');

    assert.equal(textOf(await chat('hello', 'r1', 'new')), 'Hi there');
    assert.deepEqual(await methods(), ['session/new', 'session/set_config_option', 'session/prompt']);
    assert.ok(infos().every((each) => each.isOpen && each.model.id === 'large'), 'the value never jumps back in between');
    assert.deepEqual(notes(), ['Fake opened this chat with "level" on "DEEP", not "OFF".'], 'the model changed this one too');
    assert.equal((await info('another')).model.id, 'small', 'a pick is for one chat');
});

test('a chat gets its own values back after a restart', async (t) => {
    const { start } = await makePlace(t);
    const first = await start();
    await first.chat('fill 500');
    await first.set('model', 'large');
    await first.quit();

    const { info, chat, notes, methods } = await start();
    await methods();
    const before = await info();
    assert.deepEqual([before.isOpen, before.model.id, before.context.used], [false, 'large', 500]);
    await chat('hello');
    assert.deepEqual(await methods(), ['session/load', 'session/set_config_option', 'session/prompt']);
    assert.equal((await info()).model.id, 'large');
    assert.deepEqual(notes(), []);
});

test('a message waits when the agent refuses a pick, and goes out the second time', async (t) => {
    const { start } = await makePlace(t);
    const first = await start();
    await first.chat('hello');
    await first.quit();

    const { info, set, chat, methods } = await start({ refuses: 'large' });
    await methods();
    await info('new');
    await set('model', 'large', 'new');
    const failed = await chat('hello', 'r1', 'new');
    assert.equal(failed.state, 'error');
    assert.match(JSON.stringify(failed), /did not set .{1,4}model.{1,4} to .{1,4}LARGE.{1,4}: .{1,4}large.{1,4} is not in your plan\. Your message was not sent/);
    assert.deepEqual(await methods(), ['session/new', 'session/set_config_option']);
    assert.equal((await info('new')).model.id, 'small');
    assert.equal(textOf(await chat('hello', 'r2', 'new')), 'Hi there');
});

test('a message waits when the agent would act without asking, and the user saw that it asks', async (t) => {
    const { start } = await makePlace(t);
    const first = await start();
    await first.chat('hello');
    await first.quit();

    const { info, chat, methods, request } = await start({ config: { mode: 'free' } });
    await methods();
    assert.equal((await info('new')).mode, 'Careful');
    const failed = await chat('hello', 'r1', 'new');
    assert.match(JSON.stringify(failed), /opened this chat with .{1,4}Mode.{1,4} on .{1,4}Free.{1,4}, not .{1,4}Careful.{1,4}\. It may act without asking you, so your message was not sent/);
    assert.deepEqual(await methods(), ['session/new']);
    assert.equal(textOf(await chat('hello', 'r2', 'new')), 'Hi there');
    assert.equal((await chat('hello', 'r3', 'unseen')).state, 'final', 'nobody saw other values in this one');

    const old = await chat('hello', 'r4', 'main');
    assert.match(JSON.stringify(old), /was not sent/, 'a chat from before the restart');
    await request('sessions.reset', { key: 'main' });
    assert.equal((await info()).mode, 'Free', 'a cleared chat is a new one');
});

test('a mode that the agent changed by itself is not taken for a choice of the user', async (t) => {
    const { start } = await makePlace(t);
    const first = await start({ config: { mode: 'free' } });
    await first.chat('hello');
    await first.set('mode', 'careful');
    await first.chat('switch free');
    await first.quit();

    const { chat, info, notes, methods } = await start();
    await methods();
    assert.equal((await info()).mode, 'Free');
    await chat('hello');
    assert.deepEqual(await methods(), ['session/load', 'session/prompt']);
    assert.deepEqual(notes(), ['Fake opened this chat with "Mode" on "Careful", not "Free".']);
});

test('a chat that DRAM knows no values of gets commands only, and a cleared chat forgets its picks', async (t) => {
    const { start, saved } = await makePlace(t);
    const { chat, info, set, request, infos } = await start();
    await chat('hello');
    saved.adopted = 'own-1';
    const adopted = await info('adopted');
    assert.deepEqual([adopted.options, adopted.model, adopted.commands.length], [[], null, 2]);
    await assert.rejects(set('model', 'large', 'adopted'), /has not opened this chat yet/);

    await info('new');
    await set('model', 'large', 'new');
    await request('sessions.reset', { key: 'new' });
    assert.equal(infos().at(-1).model.id, 'small');
    await chat('hello', 'r1', 'new');
    assert.equal((await info('new')).model.id, 'small');
});

test('clearing a chat in the middle of a turn leaves nothing of it', async (t) => {
    const { start } = await makePlace(t);
    const { post, set, info, request, until, chats, end } = await start();
    await post('wait');
    await until(() => chats('wait').length > 0);
    await set('model', 'large');
    await request('sessions.reset', { key: 'main' });
    await end('wait');
    assert.deepEqual([(await info()).isOpen, (await info()).model.id], [false, 'small']);
});

test('a broken file counts as no memory, and the next chat writes it again', async (t) => {
    const { start, file } = await makePlace(t);
    const first = await start();
    await first.chat('hello');
    await first.quit();
    for (const broken of ['{"offer":', '{"offer":{"info":{}},"chats":[["main",null],3]}', 'null']) {
        await writeFile(file, broken);
        assert.equal(new AgentMemory(file).offer, null);
        assert.equal(new AgentMemory(file).chat('main'), null);
    }
    const again = await start();
    assert.equal(await again.info('new'), null);
    await again.chat('hello', 'r1', 'new');
    await again.quit();
    assert.equal(new AgentMemory(file).offer.info.options.length, 4);
});

test('the oldest chats are forgotten when there are too many', () => {
    const memory = new AgentMemory();
    const kept = { values: {}, chosen: [], model: null, context: null, totalTokens: null };
    for (let i = 0; i < 60; i++) memory.setChat(`chat-${i}`, kept);
    assert.deepEqual([memory.chat('chat-9'), memory.chat('chat-10')], [null, kept]);
});
