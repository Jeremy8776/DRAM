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
