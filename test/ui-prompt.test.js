/** Each chat shows one question at a time, no chat waits for another, and every question settles. */
import assert from 'node:assert/strict';
import test from 'node:test';

import { answerUiPrompt, requestUiPrompt } from '../runtime/main/ui-prompt.js';

function setup() {
    const sent = [];
    const window = { isDestroyed: () => false };
    return { sent, windowManager: { getMainWindow: () => window, sendToRenderer: (_channel, payload) => sent.push(payload) } };
}
const settled = () => new Promise((resolve) => { setImmediate(resolve); });

test('a second question waits for the first answer', async () => {
    const { sent, windowManager } = setup();
    const first = requestUiPrompt(windowManager, { kind: 'confirm', message: '1' });
    const second = requestUiPrompt(windowManager, { kind: 'confirm', message: '2' });
    await settled();
    assert.deepEqual(sent.map((payload) => payload.message), ['1']);
    assert.equal(answerUiPrompt({ requestId: sent[0].requestId, confirmed: true }), true);
    assert.deepEqual(await first, { value: undefined, cancelled: false, confirmed: true });
    await settled();
    assert.equal(answerUiPrompt({ requestId: sent[1].requestId, confirmed: false }), true);
    assert.equal((await second).confirmed, false);
    assert.equal(answerUiPrompt({ requestId: sent[1].requestId, confirmed: true }), false);
});

test('two chats ask at the same time, and can be answered in either order', async () => {
    const { sent, windowManager } = setup();
    const ask = (sessionKey, message) => requestUiPrompt(windowManager, { kind: 'choice', sessionKey, message }, new AbortController().signal);
    const [a, b, a2] = [ask('a', 'a1'), ask('b', 'b1'), ask('a', 'a2')];
    await settled();
    assert.deepEqual(sent.map(({ message }) => message), ['a1', 'b1'], 'the second question of a chat waits');
    answerUiPrompt({ requestId: sent[1].requestId, value: 'for b' });
    assert.equal((await b).value, 'for b');
    answerUiPrompt({ requestId: sent[0].requestId, value: 'for a' });
    assert.equal((await a).value, 'for a');
    await settled();
    answerUiPrompt({ requestId: sent[2].requestId, value: 'again' });
    assert.equal((await a2).value, 'again');
});

test('a withdrawn question closes its dialog and cannot be answered', async () => {
    const { sent, windowManager } = setup();
    const controller = new AbortController();
    const shown = requestUiPrompt(windowManager, { kind: 'confirm' }, controller.signal);
    const queued = requestUiPrompt(windowManager, { kind: 'confirm' }, controller.signal);
    await settled();
    controller.abort();
    await assert.rejects(shown, /withdrawn/);
    await assert.rejects(queued, /withdrawn/);
    await settled();
    assert.deepEqual(sent.map((payload) => payload.kind), ['confirm', 'withdraw']);
    assert.equal(answerUiPrompt({ requestId: sent[0].requestId, confirmed: true }), false);
});

test('without a window the question fails, and the next one still works', async () => {
    await assert.rejects(requestUiPrompt({ getMainWindow: () => null }, {}), /UI not available/);
    const { sent, windowManager } = setup();
    const answer = requestUiPrompt(windowManager, { kind: 'text' });
    await settled();
    answerUiPrompt({ requestId: sent[0].requestId, value: 'hi' });
    assert.equal((await answer).value, 'hi');
});

test('only a question that nobody can withdraw has a time limit', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { sent, windowManager } = setup();
    const owned = requestUiPrompt(windowManager, { kind: 'choice' }, new AbortController().signal);
    await settled();
    t.mock.timers.tick(60 * 60 * 1000);
    answerUiPrompt({ requestId: sent[0].requestId, value: 'once' });
    assert.equal((await owned).value, 'once');
    const alone = requestUiPrompt(windowManager, { kind: 'text' });
    await settled();
    t.mock.timers.tick(5 * 60 * 1000);
    await assert.rejects(alone, /timed out/);
});
