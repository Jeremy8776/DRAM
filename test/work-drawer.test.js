/** The work in a chat: the interface keeps the same record as main, and the drawer can show it at any time. */
import assert from 'node:assert/strict';
import { register } from 'node:module';
import test from 'node:test';

import { Node } from './helpers/fake-page.mjs';

register('./helpers/app-paths.mjs', import.meta.url);
Object.assign(globalThis.window, { dram: { socket: { send() { } }, util: {}, storage: { get: async () => null } }, dispatchEvent() { } });
globalThis.CustomEvent ??= class { };

/** The drawer's elements. Unlike the other nodes, these know their classes. */
class Part extends Node {
    classes = new Set(['hidden']);
    text = '';
    handlers = {};
    get classList() {
        return {
            add: (name) => this.classes.add(name), remove: (name) => this.classes.delete(name), contains: (name) => this.classes.has(name),
            toggle: (name, isOn = !this.classes.has(name)) => (isOn ? this.classes.add(name) : this.classes.delete(name))
        };
    }
    set textContent(text) { this.text = text; }
    get textContent() { return this.text; }
    addEventListener(name, handler) { this.handlers[name] = handler; }
}
const page = { 'thinking-drawer': new Part(), 'thinking-status-text': new Part(), 'thinking-content': new Part(), 'btn-close-thinking': new Part() };
globalThis.document.getElementById = (id) => page[id] ?? null;

const { elements } = await import('../runtime/renderer/modules/elements.js');
const { state } = await import('../runtime/renderer/modules/state.js');
const { addMessageTo } = await import('../runtime/renderer/modules/renderer.js');
const { closeReplies, handleAgentEvent, handleChatEvent } = await import('../runtime/renderer/modules/chat-handler.js');
const { expectHistory, showHistory } = await import('../runtime/renderer/modules/chat-history.js');
const { switchTab } = await import('../runtime/renderer/modules/tabs.js');
const { closeWork, openWork } = await import('../runtime/renderer/modules/work-drawer.js');
const { workLabel, workText } = await import('../runtime/renderer/modules/work-text.js');
const { finishTurn, startTurn, translateUpdate } = await import('../runtime/main/engine/backends/acp-translate.js');

const chat = (id) => ({ id, name: id, messages: [], sessionCost: 0, localProviderRequests: {}, localModelUsage: {} });
const messages = (id = 'a') => state.sessions.find((session) => session.id === id).messages;
const drawer = () => (page['thinking-drawer'].classes.has('hidden') ? null : page['thinking-content'].text);
const isExpanded = () => page['thinking-drawer'].classes.has('expanded');

/** Sends frames the way socket.ts does. */
const receive = (frames) => frames.forEach(({ event, payload }) => (event === 'chat' ? handleChatEvent(payload) : handleAgentEvent(payload)));
function run(runId, sessionKey = 'a') {
    let { turn, frames } = startTurn(runId, sessionKey);
    receive(frames);
    return {
        add(...updates) { for (const update of updates) { ({ turn, frames } = translateUpdate(turn, update)); receive(frames); } return turn; },
        end(reason = 'end_turn') { receive(finishTurn(turn, reason)); return turn; }
    };
}
const said = (text, messageId) => ({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text }, messageId });
const thought = (text) => ({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text } });
const plan = (...states) => ({ sessionUpdate: 'plan', entries: states.map((status, i) => ({ content: `step ${i}`, status })) });
const call = (toolCallId, extra) => ({ sessionUpdate: 'tool_call', toolCallId, title: toolCallId, ...extra });
const change = { type: 'diff', path: '/w/a', oldText: 'a\nold', newText: 'a\nnew' };

test.beforeEach(() => {
    closeWork();
    elements.messages = new Node();
    Object.assign(state, { connected: true, sessions: [chat('a'), chat('b')], currentSessionId: 'a', sessionKey: 'a' });
});

test('the interface builds the same record as main', () => {
    const turn = run('same');
    turn.add(thought('Hm'), thought('m'), said('ha', 'm1'), said('ha', 'm1'), plan('pending', 'pending'), call('t', { kind: 'edit', status: 'in_progress' }),
        { sessionUpdate: 'tool_call_update', toolCallId: 't', status: 'completed', locations: [{ path: '/w/a', line: 2 }], content: [change, { type: 'content', content: { type: 'text', text: 'ok' } }] },
        plan('completed', 'pending'), said('\nDone', 'm2'), said('.', 'm2'), call('u', { rawOutput: 'raw' }));
    const { parts, text } = turn.end();
    const [reply, ...others] = messages();
    assert.deepEqual(others, []);
    assert.deepEqual([reply.content, reply.streaming], [text, false]);
    assert.deepEqual(reply.parts, parts);
    assert.deepEqual(parts.map(({ type }) => type), ['thought', 'text', 'plan', 'tool', 'diff', 'text', 'tool']);
    assert.equal(parts.at(-1).output, 'raw');
});

test('a turn that only worked leaves a message, and what still ran is not called finished', () => {
    const turn = run('silent');
    turn.add(call('build', { status: 'in_progress', rawInput: { command: 'make' } }));
    assert.match(drawer(), /BUILD \(running\)\n {2}\$ make/);
    turn.end('cancelled');
    const [reply] = messages();
    assert.equal(reply.content, '');
    assert.equal(drawer(), null, 'a small drawer goes away with its turn');
    openWork(reply);
    assert.match(drawer(), /BUILD \(not finished\)/);
    assert.equal(workLabel(reply.parts), '1 step');
});

test('the work can be opened again after the turn and after another chat', () => {
    const turn = run('again');
    turn.add(call('look', { status: 'completed' }), said('Found it'));
    turn.end();
    switchTab('b');
    assert.equal(drawer(), null);
    switchTab('a');
    assert.equal(drawer(), null);
    openWork(messages()[0]);
    assert.match(drawer(), /LOOK \(completed\)/);
    assert.equal(isExpanded(), true);
    switchTab('b');
    assert.equal(drawer(), null, 'it is about the other chat');
});

test('work in another chat stays there, and is shown when the user comes back', () => {
    const turn = run('away', 'b');
    turn.add(call('look'));
    assert.equal(drawer(), null);
    assert.equal(messages('b').length, 1);
    switchTab('b');
    assert.match(drawer(), /LOOK/);
    turn.end();
});

test('a reply that grows leaves alone what the user opened or closed', () => {
    const first = run('old');
    first.add(call('first'));
    first.end();
    const second = run('new');
    openWork(messages()[0]);
    second.add(call('second'));
    assert.match(drawer(), /FIRST/);
    page['btn-close-thinking'].handlers.click({ stopPropagation() { } });
    second.add(call('third'));
    assert.equal(drawer(), null);
    second.end();
    run('newest').add(call('fourth'));
    assert.match(drawer(), /FOURTH/);
});

test('a lost connection closes the reply, and the next one is a new message', () => {
    run('lost').add(call('look', { status: 'in_progress' }));
    closeReplies('a');
    assert.equal(messages()[0].streaming, false);
    run('next').add(said('Hi'));
    assert.deepEqual(messages().map(({ content }) => content), ['', 'Hi']);
});

test('history without the work keeps what DRAM knows of it, and history with it is taken as it is', () => {
    const turn = run('kept');
    turn.add(call('look'), said('Found it'));
    const { parts } = turn.end();
    addMessageTo('a', 'assistant', 'Hello');
    expectHistory();
    showHistory([{ role: 'assistant', content: 'Found it' }, { role: 'assistant', content: 'Found it' }, { role: 'assistant', content: 'Other', parts: [parts[0]] }]);
    assert.deepEqual(messages().map((message) => message.parts.length), [2, 0, 1]);
    assert.deepEqual(messages()[0].parts, parts);
});

test('a reply that still grows is not lost when the history comes', () => {
    const turn = run('growing');
    turn.add(said('Hel'));
    expectHistory();
    showHistory([{ role: 'user', content: 'hi' }]);
    turn.add(said('lo'));
    turn.end();
    assert.deepEqual(messages().map(({ content }) => content), ['hi', 'Hello']);
});

test('the words for the work are short and complete', () => {
    const turn = run('words');
    const { parts } = turn.add(call('t', { kind: 'edit', status: 'completed', locations: [{ path: '/w/a', line: 2 }], content: [change] }), plan('completed', 'in_progress', 'pending'), said('text'));
    turn.end();
    assert.equal(workText(parts, true), '[ACTION] EDIT (completed)\n  t\n  > target: /w/a:2\n\n[CHANGE] /w/a\n  - old\n  + new\n\n[PLAN]\n  [x] step 0\n  [>] step 1\n  [ ] step 2');
    assert.equal(workLabel(parts), '1 step, 1 file edited');
    assert.equal(workLabel([{ type: 'text', text: 'x' }]), '');
    const long = { type: 'tool', id: 'x', name: 'run', status: 'completed', output: Array.from({ length: 50 }, (_, i) => i).join('\n') };
    assert.match(workText([long], true), /\| 11\n {2}\| \.\.\. 38 more lines$/);
});
