import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';

import chokidar from 'chokidar';
import { applyDmPolicy } from '../runtime/main/state/whatsapp-dm-policy.js';
import { FakeStateManager, startSync } from './helpers/config-sync.js';

const SENDER = '+440000000000';

for (const dmPolicy of ['allowlist', 'pairing', 'disabled']) {
    test(`first start keeps an existing ${dmPolicy} policy when DRAM has no saved setting`, async (t) => {
        const whatsapp = {
            dmPolicy,
            allowFrom: [SENDER],
            accounts: { work: { dmPolicy: 'allowlist', allowFrom: [SENDER] }, home: { dmPolicy: 'pairing' } }
        };
        const nextWrite = startSync(t, new FakeStateManager({}), () => ({ channels: { whatsapp } }));
        assert.deepEqual((await nextWrite()).channels, { whatsapp });
    });
}

test('no WhatsApp block is created, with or without a saved policy', async (t) => {
    for (const settings of [{}, { dmPolicy: 'open' }, { dmPolicy: 'allowlist' }]) {
        const bare = startSync(t, new FakeStateManager(settings), () => ({}));
        assert.equal((await bare()).channels, undefined);
        const other = startSync(t, new FakeStateManager(settings), () => ({ channels: { telegram: { enabled: true } } }));
        assert.deepEqual((await other()).channels, { telegram: { enabled: true } });
        t.mock.restoreAll();
    }
});

test('a WhatsApp block without a policy stays without one, and an unknown setting is ignored', async (t) => {
    for (const dmPolicy of [undefined, '', 'everyone']) {
        const nextWrite = startSync(t, new FakeStateManager({ dmPolicy }), () => ({ channels: { whatsapp: { enabled: true } } }));
        assert.deepEqual((await nextWrite()).channels.whatsapp, { enabled: true });
        t.mock.restoreAll();
    }
});

test('the wildcard sender is only added when the user chose open in DRAM', async (t) => {
    const whatsapp = { dmPolicy: 'pairing', allowFrom: [SENDER], accounts: { work: { dmPolicy: 'pairing' } } };
    const nextWrite = startSync(t, new FakeStateManager({ dmPolicy: 'open' }), () => ({ channels: { whatsapp } }));
    assert.deepEqual((await nextWrite()).channels.whatsapp, {
        dmPolicy: 'open',
        allowFrom: [SENDER, '*'],
        accounts: { work: { dmPolicy: 'open', allowFrom: ['*'] } }
    });
    for (const policy of ['allowlist', 'pairing', 'disabled']) {
        const next = applyDmPolicy(whatsapp, policy);
        assert.deepEqual(next, { dmPolicy: policy, allowFrom: [SENDER], accounts: { work: { dmPolicy: policy } } });
    }
});

test('leaving open removes the wildcard sender but keeps the named ones', () => {
    const opened = {
        dmPolicy: 'open',
        allowFrom: [SENDER, '*'],
        accounts: { work: { dmPolicy: 'open', allowFrom: ['*'] }, home: { dmPolicy: 'open', allowFrom: [' * ', SENDER] } }
    };
    for (const dmPolicy of ['allowlist', 'pairing', 'disabled']) {
        assert.deepEqual(applyDmPolicy(opened, dmPolicy), {
            dmPolicy,
            allowFrom: [SENDER],
            accounts: { work: { dmPolicy }, home: { dmPolicy, allowFrom: [SENDER] } }
        });
    }
});

test('a wildcard sender in the config is left alone when DRAM has no saved setting', () => {
    const whatsapp = { dmPolicy: 'disabled', allowFrom: ['*'] };
    assert.equal(applyDmPolicy(whatsapp, undefined), whatsapp);
});

test('a policy edited in the config file is not widened by the next sync', async (t) => {
    const watcher = new EventEmitter();
    t.mock.method(chokidar, 'watch', () => watcher);
    let whatsapp = { dmPolicy: 'open', allowFrom: ['*'] };
    const state = new FakeStateManager({ dmPolicy: 'open' });
    const nextWrite = startSync(t, state, () => ({ channels: { whatsapp } }), 'unused-by-the-fake-watcher.json');
    await nextWrite();

    // Mixed accounts: copying one account's policy to the setting would open the other account.
    whatsapp = { accounts: { a: { dmPolicy: 'open', allowFrom: ['*'] }, b: { dmPolicy: 'allowlist', allowFrom: [SENDER] } } };
    watcher.emit('change');
    // Config sync ignores setting changes for 1 s after a reload.
    await new Promise((resolve) => setTimeout(resolve, 1100));
    assert.equal(state.get('settings.dmPolicy'), undefined);

    await state.set('settings.temperature', 0.3);
    assert.deepEqual((await nextWrite()).channels.whatsapp, whatsapp);
});
