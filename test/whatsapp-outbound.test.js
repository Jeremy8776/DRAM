import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';

import chokidar from 'chokidar';
import { applyOutboundChoice, isOutboundBlocked } from '../runtime/main/state/whatsapp-outbound.js';
import { isWhatsappOutboundEnabled } from '../runtime/renderer/modules/whatsapp-outbound.js';
import { FakeStateManager, startSync } from './helpers/config-sync.js';

const BLOCK = { action: 'deny', match: { channel: 'whatsapp' } };
const OTHER = { action: 'deny', match: { channel: 'telegram' } };
const GROUPS_ONLY = { action: 'deny', match: { channel: 'whatsapp', chatType: 'group' } };
const ONE_CHAT = { action: 'deny', match: { channel: 'whatsapp', keyPrefix: 'whatsapp:group:1' } };
const session = (...rules) => ({ scope: 'per-sender', sendPolicy: { default: 'allow', rules } });

test('first start does not block WhatsApp replies when DRAM has no saved choice', async (t) => {
    const bareState = new FakeStateManager({});
    const bare = startSync(t, bareState, () => ({ channels: { whatsapp: { enabled: true } } }));
    assert.equal((await bare()).session, undefined);
    assert.equal(isWhatsappOutboundEnabled(bareState.getAll()), true);
    t.mock.restoreAll();

    // A rule already in the config stays, and Settings shows replies as blocked.
    const blockedState = new FakeStateManager({});
    const blocked = startSync(t, blockedState, () => ({ session: session(OTHER, BLOCK) }));
    assert.deepEqual((await blocked()).session, session(OTHER, BLOCK));
    assert.equal(isWhatsappOutboundEnabled(blockedState.getAll()), false);
});

test('a choice made in DRAM adds or removes only the DRAM rules', async (t) => {
    const off = startSync(t, new FakeStateManager({ whatsappOutboundEnabled: false }), () => ({ session: session(OTHER, ONE_CHAT) }));
    assert.deepEqual((await off()).session, session(OTHER, ONE_CHAT, BLOCK));
    t.mock.restoreAll();

    const on = startSync(t, new FakeStateManager({ whatsappOutboundEnabled: true }), () => ({ session: session(OTHER, ONE_CHAT, BLOCK) }));
    assert.deepEqual((await on()).session, session(OTHER, ONE_CHAT));
});

test('a config that already matches the choice is left alone', () => {
    const perType = session(...['dm', 'group', 'channel'].map((chatType) => ({ action: 'deny', match: { channel: 'whatsapp', chatType } })));
    assert.equal(applyOutboundChoice(perType, false), perType);
    const groupsOnly = session(GROUPS_ONLY);
    assert.equal(applyOutboundChoice(groupsOnly, true), groupsOnly);
    assert.equal(isOutboundBlocked(session(ONE_CHAT).sendPolicy), false);
});

test('a rule edited in the config file wins over the saved choice', async (t) => {
    const watcher = new EventEmitter();
    t.mock.method(chokidar, 'watch', () => watcher);
    let current = session(OTHER);
    const state = new FakeStateManager({ whatsappOutboundEnabled: true });
    const nextWrite = startSync(t, state, () => ({ session: current }), 'unused-by-the-fake-watcher.json');
    await nextWrite();

    current = session(OTHER, BLOCK);
    watcher.emit('change');
    // Config sync ignores setting changes for 1 s after a reload.
    await new Promise((resolve) => setTimeout(resolve, 1100));
    assert.equal(isWhatsappOutboundEnabled(state.getAll()), false);

    await state.set('settings.temperature', 0.3);
    assert.deepEqual((await nextWrite()).session, session(OTHER, BLOCK));
});
