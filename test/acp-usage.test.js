/** How many tokens a turn used, from each way that an ACP agent can report it. */
import assert from 'node:assert/strict';
import test from 'node:test';

import { endUsage, newUsage, readOldUsage, readTokens, reduceUsage, startUsage } from '../runtime/main/engine/backends/acp-usage.js';
import { NO_INFO, reduceInfo } from '../runtime/main/engine/backends/acp-session-info.js';

const call = (usage) => ({ sessionUpdate: 'token_usage', usage });
const tokens = (inputTokens, outputTokens) => ({ totalTokens: inputTokens + outputTokens, inputTokens, outputTokens });
const cost = (amount, currency = 'USD') => ({ sessionUpdate: 'usage_update', used: 1, size: 2, cost: { amount, currency } });
/** One turn: what was reported during it, and then the answer. */
function turn(log, updates, answer = {}, field = undefined) {
    return endUsage(updates.reduce((now, update) => reduceUsage(now, update, true), startUsage(log)), answer, field);
}

test('the calls of a turn are added up, and the next turn starts at nothing', () => {
    const first = turn(newUsage(true), [call(tokens(100, 10)), call(tokens(200, 20))]);
    assert.deepEqual(first.usage, { inputTokens: 300, outputTokens: 30, cost: null });
    assert.deepEqual(turn(first.log, [call(tokens(5, 1))]).usage, { inputTokens: 5, outputTokens: 1, cost: null });
    assert.equal(turn(first.log, []).usage, null, 'not reported is not zero');
});

test('cached and thinking tokens are part of the two figures, so they are counted once', () => {
    assert.deepEqual(readTokens({ ...tokens(18000, 3000), cachedReadTokens: 12000, cachedWriteTokens: 500, thoughtTokens: 900 }), { inputTokens: 18000, outputTokens: 3000 });
    assert.deepEqual(readTokens({ totalTokens: 30, inputTokens: 20, outputTokens: null }), { inputTokens: 20, outputTokens: 10 });
    assert.deepEqual(readTokens({ totalTokens: 30, outputTokens: 10 }), { inputTokens: 20, outputTokens: 10 });
    for (const bad of [null, {}, { totalTokens: 30 }, { totalTokens: '30', inputTokens: 1 }, { inputTokens: -1, outputTokens: 2 }, { inputTokens: NaN, outputTokens: 2 }]) {
        assert.equal(readTokens(bad), null, JSON.stringify(bad));
    }
});

test('two sources at once are never added together', () => {
    const answer = { usage: tokens(9000, 900) };
    const both = turn(newUsage(true), [call(tokens(100, 10))], answer, 'total');
    assert.deepEqual(both.usage, { inputTokens: 100, outputTokens: 10, cost: null });
    // The older total still moved on, so a later turn that has only that one is right too.
    assert.deepEqual(turn(both.log, [], { usage: tokens(9050, 905) }, 'total').usage, { inputTokens: 50, outputTokens: 5, cost: null });
});

test('a call that cannot be read makes the sum unknown, and then the older field counts', () => {
    const updates = [call(tokens(100, 10)), call({ totalTokens: 50 }), call(tokens(1, 1))];
    assert.equal(turn(newUsage(true), updates).usage, null);
    assert.deepEqual(turn(newUsage(true), updates, { usage: tokens(151, 12) }, 'turn').usage, { inputTokens: 151, outputTokens: 12, cost: null });
});

test('the older field is a running total, one turn, or unknown', () => {
    const [one, two] = [{ usage: tokens(10, 2) }, { usage: tokens(25, 5) }];
    const first = turn(newUsage(true), [], one, 'total');
    assert.deepEqual(first.usage, { inputTokens: 10, outputTokens: 2, cost: null });
    assert.deepEqual(turn(first.log, [], two, 'total').usage, { inputTokens: 15, outputTokens: 3, cost: null });
    assert.deepEqual(turn(turn(newUsage(true), [], one, 'turn').log, [], two, 'turn').usage, { inputTokens: 25, outputTokens: 5, cost: null });
    assert.equal(turn(newUsage(true), [], one).usage, null);
});

test('a chat that was opened again has no earlier total', () => {
    const first = turn(newUsage(false), [cost(3)], { usage: tokens(900, 90) }, 'total');
    assert.equal(first.usage, null);
    assert.deepEqual(turn(first.log, [cost(3.5)], { usage: tokens(1000, 100) }, 'total').usage, { inputTokens: 100, outputTokens: 10, cost: 0.5 });
    // Calls need no earlier total, and a cost that came before the turn is one.
    const known = reduceUsage(newUsage(false), cost(3), false);
    assert.deepEqual(turn(known, [call(tokens(100, 10)), cost(3.25)]).usage, { inputTokens: 100, outputTokens: 10, cost: 0.25 });
    assert.equal(turn(newUsage(false), [call(tokens(100, 10)), cost(3.25)]).usage.cost, null);
});

test('a call between turns belongs to no turn, and only dollars count as cost', () => {
    const log = newUsage(true);
    assert.equal(reduceUsage(log, call(tokens(100, 10)), false), log);
    assert.equal(reduceUsage(log, cost(3, 'EUR'), true), log);
    assert.equal(reduceUsage(log, { sessionUpdate: 'usage_update', used: 1, size: 2, cost: null }, true), log);
});

test('input tokens of the older field include cached input, however the agent reports it', () => {
    const read = (usage) => Object.values(readOldUsage(usage));
    // Cache writes are left out of every part and appear only in the total. Thinking is part of the output.
    assert.deepEqual(read({ inputTokens: 4, outputTokens: 100, thoughtTokens: 30, totalTokens: 22034 }), [21934, 100]);
    // Every part is reported, and input leaves the cached parts out.
    assert.deepEqual(read({ inputTokens: 4, outputTokens: 100, cachedReadTokens: 500, cachedWriteTokens: 20, totalTokens: 624 }), [524, 100]);
    // Input already includes the cached part.
    assert.deepEqual(read({ inputTokens: 504, outputTokens: 100, cachedReadTokens: 500, totalTokens: 604 }), [504, 100]);
    // Thinking is counted apart from the output.
    assert.deepEqual(read({ inputTokens: 4, outputTokens: 100, thoughtTokens: 30, cachedReadTokens: 500, totalTokens: 634 }), [504, 130]);
    // No usable total.
    assert.deepEqual(read({ inputTokens: 4, outputTokens: 100 }), [4, 100]);
});

test("the chat's own total replaces the last one, stays when it is left out, and null clears it", () => {
    const update = (cumulativeUsage) => ({ sessionUpdate: 'usage_update', used: 1, size: 2, cumulativeUsage });
    const first = reduceInfo(NO_INFO, update({ totalTokens: 500 }));
    assert.deepEqual([first.totalTokens, first.context], [500, { used: 1, size: 2 }]);
    assert.equal(reduceInfo(first, update(undefined)), first);
    assert.equal(reduceInfo(first, update({ totalTokens: 20 })).totalTokens, 20, 'the agent started to count again');
    assert.equal(reduceInfo(first, update(null)).totalTokens, null);
    assert.equal(reduceInfo(first, update({ totalTokens: 'many' })).totalTokens, null);
});
