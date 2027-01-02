/** The engine's own model stays when the user chose none in DRAM, and DRAM shows it. */
import assert from 'node:assert/strict';
import test from 'node:test';

const { setupConfigSync } = await import('../runtime/main/state/config-sync.js');
const { modelUpdates } = await import('../runtime/main/state/engine-model.js');

/** Starts the sync against this config and these settings, and gives what it wrote. */
async function start(config, settings = {}) {
    const values = { settings: { ...settings }, plugins: [] };
    const state = {
        getAll: () => values, on() { }, get: (key) => key.split('.').reduce((at, part) => at?.[part], values),
        async set(key, value) { if (key.startsWith('settings.')) values.settings[key.slice(9)] = value; else values[key] = value; }
    };
    let written = null;
    const done = new Promise((resolve) => {
        setupConfigSync(state, { configPath: null, loadConfig: () => structuredClone(config), writeConfigFile: async (next) => { written = next; resolve(); throw new Error('stop here'); } });
        setTimeout(resolve, 300);
    });
    const { error } = console;
    console.error = () => { };
    await done;
    console.error = error;
    return { written, settings: values.settings };
}

const withModel = (model) => ({ agents: { defaults: { model } } });

test('without a choice in DRAM, the model and its fallbacks stay', async () => {
    const { written, settings } = await start(withModel({ primary: 'ollama/qwen3:14b', fallbacks: [] }));
    assert.equal(written.agents.defaults.model.primary, 'ollama/qwen3:14b');
    assert.equal(settings.modelLocal, 'ollama/qwen3:14b');
    const cloud = await start(withModel({ primary: 'openai/some-model', fallbacks: ['groq/other'] }));
    assert.deepEqual(cloud.written.agents.defaults.model, { primary: 'openai/some-model', fallbacks: ['groq/other'] });
    assert.equal(cloud.settings.model, 'openai/some-model');
});

test('the choice in DRAM wins, and no model is made up', async () => {
    const { written } = await start(withModel({ primary: 'openai/some-model' }), { model: 'anthropic/mine' });
    assert.equal(written.agents.defaults.model.primary, 'anthropic/mine');
    assert.equal('primary' in (await start({})).written.agents.defaults.model, false);
});

test('a stricter rule of the user for commands stays', async () => {
    const { written } = await start({ tools: { exec: { ask: 'always', security: 'allowlist' } } });
    assert.equal(written.tools.exec.ask, 'always');
    assert.equal(written.tools.exec.security, 'allowlist');
});

test('a bare name is a local model only with a key for local models', () => {
    assert.deepEqual(modelUpdates(withModel('qwen3:14b'), true).at(-1), { key: 'settings.modelLocal', value: 'ollama/qwen3:14b' });
    assert.deepEqual(modelUpdates(withModel('qwen3:14b'), false).at(-1), { key: 'settings.model', value: 'qwen3:14b' });
    assert.deepEqual(modelUpdates({}, true), []);
});
