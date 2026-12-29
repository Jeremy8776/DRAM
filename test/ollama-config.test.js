import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';

import { applyOllamaHost, repairOllamaProvider } from '../resources/main/engine/ollama-config.js';
import { setupConfigSync } from '../runtime/main/state/config-sync.js';

const LOCAL = 'http://localhost:11434';
const REMOTE = 'http://192.0.2.5:11434';
const USER_ENTRY = { baseUrl: `${LOCAL}/v1`, api: 'ollama', apiKey: 'x', models: [{ id: 'qwen3:14b', name: 'qwen3' }] };

test('repair removes the default host entry that 0.1.10 wrote', () => {
    for (const baseUrl of [`${LOCAL}/v1`, `${LOCAL}/v1/`, 'http://127.0.0.1:11434/v1', LOCAL]) {
        const fixed = repairOllamaProvider({ models: { providers: { ollama: { baseUrl }, other: { a: 1 } } } });
        assert.deepEqual(fixed, { models: { providers: { other: { a: 1 } } } });
    }
});

test('repair keeps a remote host and adds the models list OpenClaw needs', () => {
    const fixed = repairOllamaProvider({ models: { providers: { ollama: { baseUrl: `${REMOTE}/v1` } } } });
    assert.deepEqual(fixed.models.providers.ollama, { baseUrl: `${REMOTE}/v1`, models: [] });
});

test('repair leaves a user entry and unrelated configs alone', () => {
    const withEntry = { models: { providers: { ollama: USER_ENTRY } } };
    assert.deepEqual(repairOllamaProvider(withEntry), withEntry);
    for (const config of [{}, { models: {} }, { gateway: { mode: 'local' } }]) {
        assert.equal(repairOllamaProvider(config), config);
    }
});

test('the host setting never yields an entry without a models list', () => {
    assert.equal(applyOllamaHost(undefined, LOCAL), null);
    assert.equal(applyOllamaHost(undefined, ''), null);
    assert.deepEqual(applyOllamaHost(undefined, REMOTE), { baseUrl: `${REMOTE}/v1`, models: [] });
    assert.deepEqual(applyOllamaHost({ baseUrl: `${LOCAL}/v1`, api: 'ollama' }, LOCAL).models, []);
});

test('an empty host drops the DRAM entry but keeps a user entry', () => {
    assert.equal(applyOllamaHost({ baseUrl: `${REMOTE}/v1`, models: [] }, ''), null);
    assert.deepEqual(applyOllamaHost(USER_ENTRY, ''), USER_ENTRY);
});

test('a host never set in DRAM, or not a URL, leaves the configured host alone', () => {
    const remote = { baseUrl: `${REMOTE}/v1`, models: [] };
    for (const host of [undefined, null, 'http://']) assert.deepEqual(applyOllamaHost(remote, host), remote);
});

test('a host without a scheme gets one, and a path is kept', () => {
    assert.equal(applyOllamaHost(undefined, 'localhost:11434'), null);
    assert.equal(applyOllamaHost(undefined, '192.0.2.5:11434/').baseUrl, `${REMOTE}/v1`);
    assert.equal(applyOllamaHost(undefined, `${REMOTE}/ollama`).baseUrl, `${REMOTE}/ollama/v1`);
});

test('an API key placeholder is only kept when the key is available', () => {
    const entry = { ...USER_ENTRY, apiKey: '${OLLAMA_API_KEY}' };
    const { apiKey: _apiKey, ...withoutKey } = entry;
    assert.deepEqual(applyOllamaHost(entry, undefined, { hasApiKey: false }), withoutKey);
    assert.deepEqual(applyOllamaHost(entry, undefined, { hasApiKey: true }), entry);
});

test('the default host entry that dev builds wrote is removed too', () => {
    const entry = { baseUrl: `${LOCAL}/v1`, api: 'openai-completions', apiKey: '${OLLAMA_API_KEY}', models: [] };
    assert.equal(applyOllamaHost(entry, undefined), null);
});

test('config sync writes no broken Ollama entry for the default host', async () => {
    const state = new EventEmitter();
    state.getAll = () => ({ settings: { model: 'anthropic/x', ollamaHost: LOCAL }, plugins: [] });
    const originalConsoleError = console.error;
    console.error = () => { };
    try {
        const written = await new Promise((resolve) => setupConfigSync(state, {
            loadConfig: () => ({ models: { providers: { ollama: { baseUrl: `${LOCAL}/v1` } } } }),
            // The throw stops the sync before it writes auth profiles to the real home folder.
            writeConfigFile: async (config) => { resolve(config); throw new Error('test-stop-after-capture'); },
            configPath: null
        }));
        assert.deepEqual(written.models.providers, {});
        await new Promise((resolve) => setImmediate(resolve));
    } finally {
        console.error = originalConsoleError;
    }
});
