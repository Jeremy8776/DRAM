/** The interface's side of what an agent says about itself: whose words it shows, and where. */
import assert from 'node:assert/strict';
import { register } from 'node:module';
import test from 'node:test';

import './helpers/fake-page.mjs';

register('./helpers/app-paths.mjs', import.meta.url);
const frames = [];
const listeners = new Map();
Object.assign(globalThis.window, {
    addEventListener: (name, listener) => listeners.set(name, [...(listeners.get(name) || []), listener]),
    dispatchEvent: (event) => (listeners.get(event.type) || []).forEach((listener) => listener(event)),
    dram: { socket: { send: (frame) => frames.push(frame) }, storage: { get: async () => null, set: async () => true }, util: {} }
});

const { state } = await import('../runtime/renderer/modules/state.js');
const { setEngines } = await import('../runtime/renderer/modules/chat-engines.js');
const { agentLabel, infoOf, initSessionInfo, setOption, usesDramModel } = await import('../runtime/renderer/modules/session-info.js');
const { getActiveModelUploadPolicy } = await import('../runtime/renderer/modules/model-capabilities.js');
const { handleMessage } = await import('../runtime/renderer/modules/socket.js');

const info = (extra = {}) => ({ title: null, model: null, mode: null, options: [], commands: [], context: null, totalTokens: null, images: null, isOpen: true, ...extra });
const tell = (sessionKey, engineId, said) => handleMessage({ type: 'event', event: 'session', payload: { sessionKey, engineId, info: said } });
setEngines([{ id: 'a', name: 'Agent A', sendsInfo: true }, { id: 'b', name: 'Engine B', usesDramModel: true }, { id: 'c', name: 'Engine C' }], 'a');
state.sessions = ['a', 'b', 'c'].map((engineId) => ({ id: `with-${engineId}`, engineId, messages: [] }));
state.currentSessionId = 'with-a';
state.sessionKey = 'with-a';

test("an agent's own model takes the place of DRAM's, and the details say the rest", () => {
    assert.equal(agentLabel('with-a').name, 'Agent A', 'its name, until it says more');
    tell('with-a', 'a', info({ model: { id: 'm', name: 'Model M' }, mode: 'Ask', context: { used: 12000, size: 200000 } }));
    assert.deepEqual(agentLabel('with-a'), { name: 'Model M', details: 'Model: Model M (Agent A)\nMode: Ask\nContext: 12,000 of 200,000 tokens (6%)' });
    assert.equal(agentLabel('with-b'), null, 'this engine works with the model from Settings');
    assert.equal(agentLabel('with-c').name, 'Engine C', 'an engine that can do nothing special');
    assert.deepEqual(['with-a', 'with-b', 'with-c'].map(usesDramModel), [false, true, false]);
});

test('words from an engine that the chat no longer uses do not count', () => {
    tell('with-a', 'c', info({ model: { id: 'x', name: 'Other' } }));
    assert.equal(infoOf('with-a'), null);
    assert.equal(agentLabel('with-a').name, 'Agent A');
    tell('with-a', 'a', null);
    assert.equal(infoOf('with-a'), null);
});

test('an engine is asked once it is on screen, and only when it can answer', () => {
    frames.length = 0;
    let drawn = 0;
    initSessionInfo(() => { drawn += 1; });
    assert.deepEqual(frames.map(({ method, params }) => [method, params.sessionKey]), [['chat.info', 'with-a']]);
    handleMessage({ type: 'res', id: frames[0].id, ok: true, payload: { sessionKey: 'with-a', engineId: 'a', info: info({ images: false }) } });
    assert.deepEqual([infoOf('with-a').images, drawn], [false, 2]);
    for (const id of ['with-a', 'with-b', 'with-c']) {
        state.currentSessionId = id;
        window.dispatchEvent(new CustomEvent('dram:session:changed'));
    }
    assert.equal(frames.length, 1);
    state.currentSessionId = 'with-a';
});

test('images follow the agent, not the model in Settings', async () => {
    const policy = async (images) => { tell('with-a', 'a', info({ images })); return getActiveModelUploadPolicy(); };
    assert.deepEqual([(await policy(true)).supportsImages, (await policy(false)).supportsImages], [true, false]);
    const unknown = await policy(null);
    assert.deepEqual([unknown.supportsImages, unknown.source, unknown.modelName], [true, 'unknown', 'Agent A']);
});

test('a newer model of a known family gets images when the list does not say', async () => {
    window.dram.util = { getModels: async () => [] };
    const reads = async (id) => { state.currentActiveModelId = id; return (await getActiveModelUploadPolicy(null)).supportsImages; };
    const seen = [];
    for (const id of ['openai/gpt-5.2', 'openai/o4-mini', 'openai/o3-mini', 'openai/gpt-3.5-turbo', 'odd']) seen.push(await reads(id));
    assert.deepEqual(seen, [true, true, false, false, false]);
});

test('a change of an option ends when the agent answers, and a refusal brings its reason', async () => {
    const option = (value) => ({ id: 'mode', name: 'Mode', description: '', category: 'mode', value, choices: [] });
    tell('with-a', 'a', info({ options: [option('ask')] }));
    const ask = (value) => { frames.length = 0; const answer = setOption('with-a', 'mode', value); return { answer, id: frames[0].id }; };

    const taken = ask('code');
    assert.deepEqual([frames[0].method, frames[0].params], ['chat.setOption', { sessionKey: 'with-a', optionId: 'mode', value: 'code' }]);
    handleMessage({ type: 'res', id: taken.id, ok: true, payload: { sessionKey: 'with-a', engineId: 'a', info: info({ options: [option('code')] }) } });
    await taken.answer;
    assert.equal(infoOf('with-a').options[0].value, 'code');

    const refused = ask('free');
    handleMessage({ type: 'res', id: refused.id, ok: false, error: { message: 'Not in your plan' } });
    await assert.rejects(refused.answer, /^Error: Not in your plan$/);
    assert.equal(infoOf('with-a').options[0].value, 'code');
});
