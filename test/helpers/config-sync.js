/**
 * Runs config sync against an in-memory state and config, so no test touches real files.
 */
import { EventEmitter } from 'node:events';

import { setupConfigSync } from '../../runtime/main/state/config-sync.js';

export class FakeStateManager extends EventEmitter {
    constructor(settings) {
        super();
        this.state = { settings: { model: 'anthropic/x', ...settings }, plugins: [] };
    }

    getAll() {
        return this.state;
    }

    get(key, fallback) {
        return key.split('.').reduce((value, part) => value?.[part], this.state) ?? fallback;
    }

    async set(key, value) {
        if (key.startsWith('settings.')) this.state.settings[key.slice('settings.'.length)] = value;
        else this.state[key] = value;
        this.emit('change', { key, value });
        return true;
    }
}

/** Starts a sync and returns a function that waits for the next config DRAM would write. */
export function startSync(t, state, loadConfig, configPath = null) {
    t.mock.method(console, 'error', () => { });
    t.mock.method(console, 'log', () => { });
    const written = [];
    const waiting = [];
    setupConfigSync(state, {
        loadConfig: () => structuredClone(loadConfig()),
        writeConfigFile: async (config) => {
            if (waiting.length) waiting.shift()(config);
            else written.push(config);
            // The throw stops the sync before it writes auth profiles to the real home folder.
            throw new Error('test-stop-after-capture');
        },
        configPath
    });
    return () => (written.length ? Promise.resolve(written.shift()) : new Promise((resolve) => waiting.push(resolve)));
}
