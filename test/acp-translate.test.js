/** ACP updates become the chat events the interface understands. No process, no network. */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
    blockText, failTurn, finishTurn, readUsage, startTurn, translateUpdate, turnUsage
} from '../runtime/main/engine/backends/acp-translate.js';
import { Replay } from '../runtime/main/engine/backends/acp-replay.js';
import { permissionOutcome, permissionQuestion } from '../runtime/main/engine/backends/acp-permission.js';

const text = (value, messageId) => ({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: value }, messageId });
const textOf = (frame) => frame.payload.message?.content[0].text;

function play(...updates) {
    let { turn } = startTurn('run', 'main');
    const frames = [];
    for (const update of updates) {
        const result = translateUpdate(turn, update);
        turn = result.turn;
        frames.push(...result.frames);
    }
    return { turn, frames };
}

/** What chat-handler.ts shows: it drops the part of a delta that repeats the whole message. */
function shown(frames) {
    return frames.filter((frame) => frame.event === 'chat' && textOf(frame)).reduce((message, frame) => {
        const chunk = textOf(frame);
        return message + (message && chunk.startsWith(message) ? chunk.slice(message.length) : chunk);
    }, '');
}

test('every event names its run and chat', () => {
    const { frames } = startTurn('run', 'main');
    assert.deepEqual(frames, [{
        type: 'event', event: 'agent',
        payload: { runId: 'run', sessionKey: 'main', stream: 'lifecycle', data: { phase: 'start' } }
    }]);
});

test('a message sent again at its end is not shown twice, and its notes are kept', () => {
    const whole = [text('I could ', 'a'), text('not write it.\n', 'a')];
    assert.equal(play(...whole, text('I could not write it.\n\nNote: 1 failed', 'a')).turn.text, 'I could not write it.\n\n\nNote: 1 failed');
    assert.equal(play(...whole, text('```\nthoughts\n```\n\nI could not write it.', 'a')).turn.text, 'I could not write it.\n');
    assert.deepEqual(play(...whole, text('I could not write it.', 'a')).frames.length, 2);
    // Only the current message counts, not what came before a tool or an earlier message.
    const later = play(text('Start', 'a'), text('ing.', 'a'), { sessionUpdate: 'tool_call', toolCallId: 't', title: 'x' }, ...whole, text('I could not write it. Done', 'a'));
    assert.equal(later.turn.text, 'Starting.\n\nI could not write it.\n Done');
    // Without an id, or after a single piece, a repeat can be real text.
    assert.equal(play(text('ha'), text('ha'), text('haha')).turn.text, 'hahahaha');
    assert.equal(play(text('line\n', 'a'), text('line\n', 'a')).turn.text, 'line\nline\n');
});

test('streamed text arrives whole, even when a chunk repeats the text so far', () => {
    const { turn, frames } = play(text('ha'), text('ha'), text(' haha'));
    assert.equal(turn.text, 'haha haha');
    assert.equal(shown(frames), 'haha haha');
    assert.equal(shown([...frames, ...finishTurn(turn, 'end_turn')]), 'haha haha');
});

test('text after a tool or in a new message starts a new paragraph', () => {
    const tool = { sessionUpdate: 'tool_call', toolCallId: 't', title: 'Look' };
    assert.equal(play(text('One.'), tool, text('Two.')).turn.text, 'One.\n\nTwo.');
    assert.equal(play(text('One.', 'a'), text('Two.', 'b'), text(' Three.', 'b')).turn.text, 'One.\n\nTwo. Three.');
});

test('translating does not change the state it was given', () => {
    const { turn } = startTurn('run', 'main');
    const before = structuredClone(turn);
    translateUpdate(turn, text('Hi'));
    translateUpdate(turn, { sessionUpdate: 'tool_call', toolCallId: 't', title: 'Look' });
    assert.deepEqual(turn, before);
});

test('a tool keeps its details across partial updates and reports only real changes', () => {
    const { frames } = play(
        { sessionUpdate: 'tool_call', toolCallId: 't', title: 'Run tests', kind: 'execute', rawInput: { command: ['npm', 'test'] } },
        { sessionUpdate: 'tool_call_update', toolCallId: 't', status: 'in_progress' },
        { sessionUpdate: 'tool_call_update', toolCallId: 't', content: [{ type: 'content', content: { type: 'text', text: 'ok 1' } }] },
        { sessionUpdate: 'tool_call_update', toolCallId: 't', status: 'completed' }
    );
    assert.deepEqual(frames.map((frame) => [frame.payload.stream, frame.payload.data.name, frame.payload.data.status, frame.payload.data.command, frame.payload.data.output]), [
        ['tool', 'execute', 'pending', 'npm test', ''],
        ['tool', 'execute', 'running', 'npm test', ''],
        ['tool', 'execute', 'running', 'npm test', 'ok 1'],
        ['tool', 'execute', 'completed', 'npm test', 'ok 1']
    ]);
    const same = { sessionUpdate: 'tool_call', toolCallId: 't', title: 'x', status: 'completed' };
    assert.equal(play(same, same).frames.length, 1);
    assert.equal(play({ sessionUpdate: 'tool_call', toolCallId: 't', title: 'Ask memory', kind: 'other' }).frames[0].payload.data.name, 'Ask memory');
});

test('thoughts and plans are shown, and unknown updates are ignored', () => {
    const { frames } = play(
        { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Hmm' } },
        { sessionUpdate: 'plan', entries: [{ content: 'Read', priority: 'high', status: 'completed' }] },
        { sessionUpdate: 'something_new', content: 1 },
        {}, null
    );
    assert.deepEqual(frames.map((frame) => frame.payload.data), [
        { type: 'thinking', thinking: 'Hmm' },
        { entries: [{ content: 'Read', status: 'completed' }] }
    ]);
});

test('a turn ends with one final or error event, whatever the stop reason', () => {
    const { turn } = play(text('Half'));
    const last = (...args) => finishTurn(...args).filter((frame) => frame.event === 'chat');
    assert.equal(textOf(last(turn, 'end_turn')[0]), 'Half');
    assert.match(textOf(last(turn, 'max_tokens')[0]), /^Half\n\n_Stopped: .*token limit/);
    assert.match(textOf(last(startTurn('r', 'm').turn, 'end_turn')[0]), /There was no reply/);
    assert.deepEqual(last(turn, 'cancelled')[0].payload, { runId: 'run', sessionKey: 'main', state: 'final' });
    assert.equal(last(startTurn('r', 'm').turn, 'refusal')[0].payload.state, 'error');
    assert.equal(failTurn(turn, 'Broken').find((frame) => frame.event === 'chat').payload.errorMessage, 'Broken');
    for (const reason of ['end_turn', 'max_tokens', 'max_turn_requests', 'refusal', 'cancelled', 'new_reason']) {
        assert.equal(last(turn, reason).length, 1, reason);
    }
});

test('a replayed conversation is rebuilt turn by turn, as a live one would be', () => {
    const user = (value, messageId) => ({ sessionUpdate: 'user_message_chunk', content: { type: 'text', text: value }, messageId });
    const work = [text('A'), text('B'), { sessionUpdate: 'tool_call', toolCallId: 't', title: 'x' }, text('C', 'next')];
    const replay = new Replay();
    for (const update of [user('Q'), user('?'), ...work, user('one', '1'), user('two', '2'), { sessionUpdate: 'plan', entries: [] }, text('D')]) replay.add(update);
    const { turn } = play(...work);
    assert.equal(turn.parts.length, 3);
    assert.deepEqual(replay.messages, [
        { role: 'user', content: 'Q?' }, { role: 'assistant', content: 'AB\n\nC', parts: turn.parts },
        { role: 'user', content: 'one' }, { role: 'user', content: 'two' }, { role: 'assistant', content: 'D' }
    ]);
    assert.deepEqual(new Replay().messages, []);
    assert.equal(blockText({ type: 'resource_link', uri: 'https://x', name: 'Page' }), 'Page');
    assert.equal(blockText({ type: 'image', data: 'AAAA' }), '[image]');
});

test('input tokens include cached input, however the agent reports it', () => {
    const read = (usage) => { const { inputTokens, outputTokens } = readUsage(usage, null); return [inputTokens, outputTokens]; };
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

test('usage is what this turn added, and is unknown without an earlier total', () => {
    const total = (inputTokens, outputTokens, cost) => ({ inputTokens, outputTokens, cost });
    assert.deepEqual(turnUsage(total(10, 2, null), total(25, 5, null)), total(15, 3, null));
    assert.deepEqual(turnUsage(total(10, 2, 1), total(25, 5, 1.5)), total(15, 3, 0.5));
    assert.equal(turnUsage(null, total(25, 5, 1)), null);
});

const once = { optionId: 'once', name: 'Yes', kind: 'allow_once' };
const always = { optionId: 'always', name: 'Always', kind: 'allow_always' };
const no = { optionId: 'no', name: 'No', kind: 'reject_once' };

test('the answer is the option the user pressed, and no answer is a no', () => {
    const picked = (optionId) => ({ outcome: { outcome: 'selected', optionId } });
    assert.deepEqual(permissionOutcome('always', [always, once, no]), picked('always'));
    assert.deepEqual(permissionOutcome(null, [always, once, no]), picked('no'));
    assert.deepEqual(permissionOutcome('made-up', [always, once, no]), picked('no'));
    // Never a lasting no that the user did not press.
    const never = { optionId: 'never', name: 'Never', kind: 'reject_always' };
    assert.deepEqual(permissionOutcome(null, [once, never]), { outcome: { outcome: 'cancelled' } });
    assert.deepEqual(permissionOutcome('never', [once, never]), picked('never'));
    assert.equal(permissionQuestion('Agent', { toolCallId: 't' }, [no]), null);
});

test('every answer is offered in the words of the agent, and lasting ones are marked', () => {
    assert.deepEqual(permissionQuestion('Agent', { toolCallId: 't' }, [always, once, no, { optionId: 'x', name: 'X', kind: 'odd' }, null]).choices, [
        { id: 'always', label: 'Always', tone: 'yes', lasting: true },
        { id: 'once', label: 'Yes', tone: 'yes', lasting: false },
        { id: 'no', label: 'No', tone: 'no', lasting: false }
    ]);
    const answers = ['Keep both', 'Keep mine', 'Delete all\u202e'].map((name, i) => ({ optionId: `choice-${i}`, name, kind: 'allow_once' }));
    const question = permissionQuestion('Agent', { toolCallId: 't', title: 'Which file?' }, [...answers, no]);
    assert.deepEqual([question.title, question.message], ['Agent has a question', 'Which file?']);
    assert.deepEqual(question.choices.map(({ label }) => label), ['Keep both', 'Keep mine', 'Delete all\\u202e', 'No']);
});

test('the question shows the whole command and makes hidden characters visible', () => {
    const question = permissionQuestion('Agent', {
        toolCallId: 't', title: 'Tidy up', rawInput: { command: 'ls\nrm -rf / \u202e#safe' }
    }, [once]);
    assert.equal(question.message, 'Agent wants to: Tidy up');
    assert.equal(question.detail, '$ ls\nrm -rf / \\u202e#safe');
    const long = permissionQuestion('Agent', { toolCallId: 't', rawInput: { command: 'x'.repeat(30_000) } }, [once]);
    assert.match(long.detail, /^WARNING: 10002 more characters are not shown/);
    const odd = permissionQuestion('Agent', { toolCallId: 't', rawInput: { command: ['rm', 'a b'], force: true, note: 'x\u{e0041}\u3164\ty' } }, [once]);
    assert.equal(odd.detail, '$ rm a b');
    assert.match(odd.raw, /"a b"[^]*"force": true[^]*x\\ue0041\\u3164\\ty/);
});

test('the question shows only the lines an edit changes', () => {
    const diff = { type: 'diff', path: '/w/a.txt', oldText: 'one\ntwo\nthree', newText: 'one\n2\nthree' };
    assert.equal(permissionQuestion('Agent', { toolCallId: 't', title: 'Edit', content: [diff] }, [once]).detail, '/w/a.txt\n- two\n+ 2');
});
