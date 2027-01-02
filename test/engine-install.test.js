/** Settings > Engine asks the engine for new chats, and a model gets its provider in one place. */
import assert from 'node:assert/strict';
import test from 'node:test';

import { backendRegistry } from '../runtime/main/engine/backends/backend-registry.js';
import { OpenClawBackend } from '../runtime/main/engine/backends/openclaw-backend.js';
import { registerEngineInstallHandlers } from '../runtime/main/ipc/engine-install.js';
import { providerOf, withProvider } from '../runtime/shared/model-id.js';

test('DRAM installs only an engine that says how, and names it as it calls itself', async () => {
    const handlers = {};
    registerEngineInstallHandlers({ handle: (name, run) => { handlers[name.slice(7)] = async (...args) => run({}, ...args); } });
    const calls = [];
    const install = { repairCommand: 'made-up --fix', discover: async () => ({ installed: true, source: 'global', version: '1.2.3' }), install: async (version) => { calls.push(version); return { success: true }; }, listBackups: async () => [], getAvailableVersions: async () => ['1.2.3'], createBackup: async () => ({ success: true }), restoreBackup: async (file) => { calls.push(file); return { success: true }; } };
    const current = backendRegistry.getCurrentEngine;
    try {
        backendRegistry.getCurrentEngine = () => new OpenClawBackend({}, () => { }, { install });
        assert.deepEqual(await handlers.discover(), { name: 'OpenClaw', repairCommand: 'made-up --fix', installed: true, source: 'global', version: '1.2.3' });
        await handlers.install();
        await handlers.restoreBackup('a file');
        assert.deepEqual(calls, ['latest', 'a file']);
        for (const engine of [new OpenClawBackend({}, () => { }), { name: 'Other' }, null]) {
            backendRegistry.getCurrentEngine = () => engine;
            await assert.rejects(handlers.install(), /DRAM does not install/);
        }
    } finally {
        backendRegistry.getCurrentEngine = current;
    }
});

test('a model without a provider gets the one that its name says', () => {
    const cases = { 'claude-x': 'anthropic/claude-x', 'gpt-4o': 'openai/gpt-4o', 'o3-mini': 'openai/o3-mini', ' gemini-1 ': 'google/gemini-1', 'llama3:8b': 'ollama/llama3:8b', 'a/gpt': 'a/gpt', 'solo1-model': 'solo1-model', odd: 'odd', '': '' };
    assert.deepEqual(Object.keys(cases).map(withProvider), Object.values(cases));
    assert.deepEqual([withProvider(null), providerOf('A/b'), providerOf('odd'), providerOf(7)], ['', 'a', null, null]);
});
