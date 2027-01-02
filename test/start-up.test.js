/** The window opens without waiting for an engine, and its lists come later. */
import { Node } from './helpers/fake-page.mjs';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import test from 'node:test';

register('./helpers/app-paths.mjs', import.meta.url);

const never = () => new Promise(() => { });
const tick = () => new Promise((resolve) => setTimeout(resolve, 20));
const stored = { 'settings.workspacePath': 'C:\\work', 'dram.onboardingComplete': true };
const storage = { get: async (key) => (key.startsWith('dram.onboardingComplete') ? true : stored[key]), getAll: async () => ({}), set: async () => true };
let byId = {};
document.head = new Node();
document.getElementById = (id) => byId[id] || null;
window.dram = { storage, util: {}, app: {}, gateway: {}, socket: { send() { } } };

const { loadUiComponents } = await import('../runtime/renderer/modules/ui-loader.js');
const { fillSettingsLists } = await import('../runtime/renderer/modules/settings-lists.js');
const { startFallbacks } = await import('../runtime/renderer/modules/start-fallbacks.js');
const { renderPluginsGrid } = await import('../runtime/renderer/components/settings/tabs/plugins.js');
const { state } = await import('../runtime/renderer/modules/state.js');
const { elements } = await import('../runtime/renderer/modules/elements.js');
const { connect, sendMessage } = await import('../runtime/renderer/modules/socket.js');
const { setEngines } = await import('../runtime/renderer/modules/chat-engines.js');

test('an engine that never answers does not hold the window back', async () => {
    byId = { 'settings-view': Object.assign(new Node(), { insertAdjacentHTML() { } }) };
    window.dram.util = Object.fromEntries(['getModels', 'getPlugins', 'getSkills', 'getChannels', 'getDevices', 'getMemoryStatus', 'getHealth'].map((name) => [name, never]));
    const first = await Promise.race([loadUiComponents().then(() => 'open'), new Promise((resolve) => setTimeout(() => resolve('still waiting'), 2000))]);
    assert.equal(first, 'open');
    const page = byId['settings-view'].innerHTML;
    assert.match(page, /Loading plugins/);
    assert.match(page, /Loading skills/);
});

test('the lists replace "loading", and a list that cannot be read does not load for ever', async () => {
    const skills = new Node();
    const replaced = [];
    byId = { 'skills-content-mount': skills, 'plugin-empty': { replaceWith: (next) => replaced.push(next) } };
    document.createElement = () => Object.assign(new Node(), { querySelector(selector) { return this.innerHTML.includes(`class="${selector.slice(1)}`) ? this.innerHTML : null; } });
    window.dram.util = { getModels: async () => [], getSkills: async () => { throw new Error('no engine'); }, getPlugins: async () => [{ id: 'slack', name: 'Slack' }] };
    await fillSettingsLists();
    assert.match(skills.innerHTML, /skill-empty/);
    assert.doesNotMatch(skills.innerHTML, /Loading/);
    assert.equal(replaced.length, 1);
    assert.match(replaced[0], /Slack/);
    assert.doesNotMatch(renderPluginsGrid([]), /Loading/);
});

test('a list that Settings has shown in the meantime stays', async () => {
    const skills = new Node();
    byId = { 'skills-content-mount': skills, 'skill-registry': new Node(), 'plugin-registry': { replaceWith: () => assert.fail('the newer list was replaced') } };
    window.dram.util = { getModels: async () => [], getSkills: async () => [{ id: 'old' }], getPlugins: async () => [{ id: 'old' }] };
    await fillSettingsLists();
    assert.equal(skills.innerHTML, undefined);
});

test('the saved fallback models are there at once, and the engine\'s own ones replace them', async () => {
    let answer;
    let changes = 0;
    const start = (saved) => startFallbacks({ saved, clean: (ids) => ids.filter((id) => id !== 'primary'), nameOf: (id) => id.toUpperCase(), onChange: () => { changes++; } });
    window.dram.gateway.getFallbackChain = () => new Promise((resolve) => { answer = resolve; });
    const { engineRead } = start(['saved', 'primary']);
    assert.deepEqual([state.fallbackChain, state.models.fallback.name], [['saved'], 'SAVED']);
    answer({ success: true, fallbacks: ['own'] });
    await engineRead;
    assert.deepEqual([state.fallbackChain, state.models.fallback.id, changes], [['own'], 'own', 1]);

    for (const broken of [async () => { throw new Error('no engine'); }, async () => ({ success: false, fallbacks: [] })]) {
        window.dram.gateway.getFallbackChain = broken;
        await start([]).engineRead;
        assert.deepEqual([state.fallbackChain, state.models.fallback.id, changes], [[], 'none', 1]);
    }
});

test('a message that is sent too early stays in the box, and DRAM says so', async () => {
    const toasts = new Node();
    byId = { 'dram-toast-stack': toasts };
    const sent = [];
    window.dram.socket.send = (each) => sent.push(each);
    elements.messageInput = { value: 'hello' };
    Object.assign(state, { connected: false, connecting: true, attachments: [] });
    await sendMessage();
    await tick();
    assert.deepEqual([elements.messageInput.value, sent], ['hello', []]);
    assert.match(JSON.stringify(toasts.children.map(({ innerHTML }) => innerHTML)), /still starting/);
});

test('without an agent DRAM connects to nobody, and says what to do', async () => {
    const toasts = new Node();
    byId = { 'dram-toast-stack': toasts };
    const asked = [];
    Object.assign(window.dram.socket, { send: (each) => asked.push(each), connect: (id) => asked.push(['connect', id]) });
    elements.messageInput = { value: 'hello' };
    Object.assign(state, { connected: false, connecting: false, isConnectionWanted: false, attachments: [] });
    setEngines([{ id: 'a', name: 'A', pages: [] }], null);
    await connect();
    await sendMessage();
    await tick();
    assert.deepEqual([asked, state.connecting, elements.messageInput.value], [[], false, 'hello']);
    assert.match(JSON.stringify(toasts.children.map(({ innerHTML }) => innerHTML)), /Choose an agent first/);
    assert.equal(state.isConnectionWanted, true, 'so that a choice connects at once');

    setEngines([{ id: 'a', name: 'A', pages: [] }], 'a');
    await connect();
    assert.equal(asked.length, 1);
    Object.assign(state, { connecting: false });
});
