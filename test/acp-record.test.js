/** What an ACP agent reports with an id of its own: where the news goes, in main and in the interface, also after the turn. */
import assert from 'node:assert/strict';
import { register } from 'node:module';
import test from 'node:test';

import { Node } from './helpers/fake-page.mjs';
import { setup, textOf } from './helpers/acp-chat.mjs';
import { applyRecord } from '../runtime/main/engine/backends/acp-record.js';
import { finishTurn, startTurn } from '../runtime/main/engine/backends/acp-translate.js';
import { changePart, hasLasting, hasWork, readParts } from '../runtime/shared/message-parts.js';

register('./helpers/app-paths.mjs', import.meta.url);
Object.assign(globalThis.window, { dram: { socket: { send() { } }, util: {}, storage: { get: async () => null } }, dispatchEvent() { } });
globalThis.CustomEvent ??= class { };
const { elements } = await import('../runtime/renderer/modules/elements.js');
const { state } = await import('../runtime/renderer/modules/state.js');
const { handleAgentEvent, handleChatEvent } = await import('../runtime/renderer/modules/chat-handler.js');
const { expectHistory, showHistory } = await import('../runtime/renderer/modules/chat-history.js');
const { rowBody, rowLabel } = await import('../runtime/renderer/modules/row-text.js');

/** An agent with the interface behind it. The chat is `main`. */
function chatWith(t, options) {
    elements.messages = new Node();
    Object.assign(state, { connected: true, sessions: [{ id: 'main', name: 'main', messages: [], localProviderRequests: {} }], currentSessionId: 'main', sessionKey: 'main' });
    const agent = setup(t, {
        ...options,
        onSend: (channel, { event, payload }) => { if (event === 'chat') handleChatEvent(payload); else if (event === 'agent') handleAgentEvent(payload); }
    });
    const shown = () => state.sessions[0].messages;
    const history = async () => (await agent.request('chat.history', { sessionKey: 'main' })).data.messages;
    /** Both sides have the same record. */
    const same = async () => assert.deepEqual(shown().filter(({ role }) => role === 'assistant').map(({ parts }) => (hasWork(parts) ? parts : undefined)),
        (await history()).filter(({ role }) => role === 'assistant').map(({ parts }) => parts));
    return { ...agent, shown, history, same };
}

const summary = (status, extra = {}) => ({ type: 'summary', id: 'c', status, text: '', ...extra });
const text = (words) => [{ type: 'text', text: words }];

/** Gives updates to one reply, as a session does. */
function record(...updates) {
    const reply = startTurn('r', 'a').turn;
    for (const update of updates) applyRecord({ compactionId: 'c', ...update }, { replies: [reply], current: () => reply });
    return reply.parts;
}
const update = (status, extra) => ({ sessionUpdate: 'compaction_update', status, ...extra });
const chunk = (words) => ({ sessionUpdate: 'compaction_summary_chunk', content: { type: 'text', text: words } });

test('a summary is patched: left out keeps, null clears, and a whole one replaces the pieces', () => {
    assert.deepEqual(record(update('completed')), [summary('completed')], 'one update is enough');
    assert.deepEqual(record(chunk('One '), update('in_progress'), chunk('two')), [summary('in_progress', { text: 'One two' })], 'a piece can come first');
    assert.deepEqual(record(chunk('One'), update('completed', { summary: text('Whole') }), chunk('!')), [summary('completed', { text: 'Whole!' })]);
    for (const nothing of [null, []]) assert.deepEqual(record(chunk('One'), update('cancelled', { summary: nothing })), [summary('cancelled')]);
    assert.deepEqual(record(update('failed', { error: 'Busy' }), update('failed')), [summary('failed', { error: 'Busy' })]);
    assert.deepEqual(record(update('failed', { error: 'Busy' }), update('completed', { error: null })), [summary('completed')]);
    assert.deepEqual(record(update('_later')), [summary('_later')], 'a word that DRAM does not know is kept');
});

test('broken news changes nothing', () => {
    for (const broken of [{ ...update('completed'), compactionId: null }, { ...update('completed'), compactionId: '' }, update(undefined), chunk(''), { sessionUpdate: 'compaction_summary_chunk' }]) {
        assert.deepEqual(record(broken), []);
    }
    assert.equal(applyRecord({ compactionId: 'c', ...update('completed') }, { replies: [], current: () => null }), null, 'nowhere to show it');
});

test('a very long summary is cut and says so, and a file brings it back', () => {
    const [part] = record(chunk('x'.repeat(80_000)), chunk('end'));
    assert.deepEqual([part.text.length, part.shortened], [50_000, true]);
    assert.deepEqual(record(chunk('x'.repeat(80_000)), update('completed'))[0].shortened, true);
    const kept = [summary('failed', { text: 'a', error: 'b' })];
    assert.deepEqual(readParts(JSON.parse(JSON.stringify(kept))), kept);
    assert.deepEqual(readParts([{ type: 'summary', id: 'c', text: 'no state' }]), []);
    assert.equal(hasLasting(kept), true);
    assert.equal(changePart(kept, { put: kept[0] }), kept, 'nothing new');
});

test('the words of a summary say how it ended', () => {
    const label = (status, isLive = false) => rowLabel(summary(status), isLive);
    assert.equal(label('completed'), 'Older messages were summarised');
    assert.equal(label('in_progress', true), 'Summarising older messages...');
    assert.equal(label('in_progress'), 'Summary of older messages, not finished');
    assert.equal(label('toString'), 'Summary of older messages');
    assert.equal(rowBody(summary('completed')), '', 'there is nothing to open');
});

test('a summary keeps its place in the reply, live and when the chat is opened again', async (t) => {
    const live = chatWith(t);
    assert.equal(textOf(await live.chat('compact')), 'Before.After.');
    const parts = [{ type: 'text', text: 'Before.' }, { type: 'summary', id: 'c1', status: 'completed', text: '## Kept\n\nThe user mends a **door**.' }, { type: 'text', text: 'After.' }];
    assert.deepEqual(live.shown()[0].parts, parts);
    await live.same();

    const again = chatWith(t, { saved: { main: 'old' }, options: { compacted: true } });
    assert.deepEqual((await again.history()).at(-1).parts, parts);
});

test('a command that only makes the memory shorter is not called a missing reply', async (t) => {
    const { chat, shown, same } = chatWith(t);
    assert.equal(textOf(await chat('compact-only completed', 'r1')), '');
    await chat('compact-only failed', 'r2');
    assert.deepEqual(shown().map(({ content, streaming, parts }) => [content, streaming, parts[0].status, parts[0].text || parts[0].error]), [
        ['', false, 'completed', 'All of it.'], ['', false, 'failed', 'The model is busy']
    ]);
    await same();
    assert.equal(finishTurn(startTurn('r', 'a').turn, 'end_turn')[1].payload.message.content[0].text, '_There was no reply._');
});

test('what goes on after its turn stays in its reply, and something new gets a message of its own', async (t) => {
    const { chat, shown, until, same, history } = chatWith(t);
    await chat('compact-late');
    assert.equal(shown()[0].parts[1].status, 'in_progress');
    await until(() => shown().length === 2 && !shown()[1].streaming);
    assert.deepEqual(shown().map(({ parts }) => parts.filter(({ type }) => type === 'summary').map(({ id, status }) => [id, status])), [[['c2', 'completed']], [['c3', 'completed']]]);
    assert.equal(shown()[0].streaming, false);
    await same();

    // The chat is drawn again from what main knows, and can still be changed.
    expectHistory();
    showHistory(await history());
    assert.ok(shown().slice(1).every(({ runId }) => runId));
});

test('news about a reply that the chat no longer has makes no new message', () => {
    Object.assign(state, { sessions: [{ id: 'main', name: 'main', messages: [] }], currentSessionId: 'main', sessionKey: 'main' });
    handleAgentEvent({ runId: 'gone', sessionKey: 'main', stream: 'record', isOver: true, data: { put: summary('completed') } });
    assert.deepEqual(state.sessions[0].messages, []);
});
