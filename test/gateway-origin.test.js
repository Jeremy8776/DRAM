/** Which web addresses DRAM lets talk to the engine's gateway, and that a user's own list stays. */
import assert from 'node:assert/strict';
import test from 'node:test';

import { allowedOrigins, DRAM_ORIGIN } from '../resources/main/engine/gateway-origin.js';
import { FakeStateManager, startSync } from './helpers/config-sync.js';

const OWN = [DRAM_ORIGIN];
const withList = (list, more = {}) => ({ ...more, controlUi: { allowedOrigins: list } });

test('DRAM names only itself, also in place of the star that it wrote before', () => {
    for (const gateway of [undefined, {}, { controlUi: {} }, withList([]), withList('*'), withList(['*']), withList(['*'], { bind: 'loopback', tailscale: { mode: 'off' } })]) {
        assert.deepEqual(allowedOrigins(gateway), OWN, JSON.stringify(gateway));
    }
});

test('a list of the user stays, and so does the star on a gateway that others can reach', () => {
    for (const list of [['https://me.example'], ['*', 'https://me.example']]) assert.equal(allowedOrigins(withList(list)), list);
    for (const more of [{ bind: 'lan' }, { bind: 'auto' }, { tailscale: { mode: 'serve' } }]) assert.deepEqual(allowedOrigins(withList(['*'], more)), ['*'], JSON.stringify(more));
});

test('a config that DRAM writes later has the same list', async (t) => {
    for (const [list, expected] of [[['*'], OWN], [['https://me.example'], ['https://me.example']]]) {
        const state = new FakeStateManager({});
        const next = startSync(t, state, () => ({ gateway: withList(list) }));
        await state.set('settings.model', 'anthropic/y');
        assert.deepEqual((await next()).gateway.controlUi.allowedOrigins, expected);
    }
});
