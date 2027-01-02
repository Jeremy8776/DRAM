/** Subagents of an ACP agent: their rows, what they may ask, how they are stopped, and what DRAM does not claim. */
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { chatWith, page } from './helpers/acp-page.mjs';
import { textOf } from './helpers/acp-chat.mjs';
import { OTHER_FOLDER } from './helpers/fake-acp-subagents.mjs';
import { createChatFiles } from '../runtime/main/engine/backends/chat-files.js';
import { reportedFiles } from '../runtime/shared/changed-files.js';
import { changePart, readParts, restParts } from '../runtime/shared/message-parts.js';

const { inTree, rowHint, rowLabel } = await import('../runtime/renderer/modules/row-text.js');
const { workText } = await import('../runtime/renderer/modules/work-text.js');
const agentsIn = ({ parts = [] }) => parts.filter(({ type }) => type === 'agent');
const wordsOf = ({ parts }) => parts.filter(({ type }) => type === 'text').map(({ text }) => text).join('|');
const labels = (message) => agentsIn(message).map((agent) => rowLabel(agent, false));
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('each subagent has a row with its own work, and the chat keeps its own words', async (t) => {
    const { chat, shown, same, sent, infos } = chatWith(t);
    assert.equal(textOf(await chat('sub')), 'I ask a tester.\n\nThe tester is done.');
    const [reply] = shown();
    const [tester, oiler] = agentsIn(reply);
    assert.deepEqual(tester.parts.map(({ type }) => type), ['mail', 'text', 'tool', 'text']);
    assert.deepEqual(tester.parts[0], { type: 'mail', id: 'm1', way: 'from', who: 'Fake', text: 'Test the **door**.' });
    assert.equal(wordsOf(tester), 'I look now.|It is stuck.It opens.');
    assert.deepEqual(oiler.parts.map(({ type }) => type), ['thought', 'tool', 'diff', 'plan']);
    assert.deepEqual([oiler.parent, oiler.folder, oiler.canStop, tester.canStop], [tester.id, OTHER_FOLDER, undefined, true]);
    assert.deepEqual(labels(reply), ['Subagent: Tester, finished', 'Subagent: Oiler, failed']);
    assert.equal(rowHint(oiler), `It works in ${OTHER_FOLDER}.\nIt failed: No oil left`);
    await same();

    const work = workText(reply.parts, true);
    assert.match(work, /\[SUBAGENT\] Subagent: Tester, finished/);
    assert.match(work, /\[MESSAGE\] From Tester\n {2}\| Done/);
    assert.match(work, /Subagent: Tester\n.*Subagent: not known any more/);
    assert.deepEqual(reportedFiles(reply.parts).map(({ path: file }) => file), [path.join(OTHER_FOLDER, 'door.txt')]);

    const notice = sent.map(([, { payload }]) => payload).find(({ stream }) => stream === 'notice');
    assert.equal(notice.data.from, 'subagent "Oiler" of Fake');
    assert.ok(infos().every((info) => !JSON.stringify(info ?? '').includes('deep')), 'its commands are not for the user');
    assert.ok(infos().every((info) => info?.context?.used !== 7), 'its context is its own');
});

test('more work in a later turn gets a row there, and the row before stays as it was', async (t) => {
    const { chat, shown, same } = chatWith(t);
    await chat('sub', 'r1');
    await chat('sub-more', 'r2');
    const replies = shown().filter(({ role }) => role === 'assistant');
    assert.deepEqual(replies.map((message) => agentsIn(message).map(wordsOf)), [['I look now.|It is stuck.It opens.', ''], ['Again.']]);
    assert.equal(agentsIn(replies[1])[0].parts[0].text, 'Once more.');
    await same();
});

test('a subagent that works on after the turn stays in its row, and its work counts as work after the turn', async (t) => {
    const turns = [];
    const turnRecorder = { before: async (_chat, id) => { turns.push(['before', id]); }, after: async (id, end) => { turns.push(['after', id, end?.usedTools]); }, goOn: (_chat, id) => turns.push(['goOn', id]) };
    const { chat, shown, until, same } = chatWith(t, { turnRecorder });
    await chat('sub-late', 'r1');
    assert.deepEqual(labels(shown()[0]), ['Subagent: Tester, working']);
    await pause(500);
    assert.deepEqual(turns.map(([what]) => what), ['before', 'after', 'goOn'], 'a silence does not end it');
    assert.equal(turns[1][2], true, 'the tool of a subagent counts');
    await until(() => shown().length === 2 && !shown()[1].streaming);
    assert.deepEqual(shown().map(({ content }) => content), ['It works on.', 'It is done now.']);
    assert.deepEqual([labels(shown()[0]), wordsOf(agentsIn(shown()[0])[0])], [['Subagent: Tester, finished'], 'I look now.|It is stuck. Nearly.']);
    assert.deepEqual(turns.slice(3).map(([what, id]) => [what, id === turns[2][1]]), [['after', true]]);
    await same();
});

test('one subagent can be stopped, but only when its agent allows that', async (t) => {
    const { chat, shown, request, until } = chatWith(t);
    await chat('sub-wait', 'r1');
    const [{ id }] = agentsIn(shown()[0]);
    await assert.rejects(request('chat.stopChild', { sessionKey: 'main', childId: 'other' }), /does not let DRAM stop/);
    await assert.rejects(request('chat.stopChild', { sessionKey: 'other', childId: id }), /does not let DRAM stop/);
    assert.equal((await request('chat.stopChild', { sessionKey: 'main', childId: id })).ok, true);
    await until(() => labels(shown()[0])[0] === 'Subagent: Tester, stopped');
    assert.match(wordsOf(agentsIn(shown()[0])[0]), /Stopping\.$/);
});

test('a subagent that may not be stopped has no button', async (t) => {
    const { chat, shown, request } = chatWith(t);
    await chat('sub-wait fixed', 'r1');
    const [{ id, canStop }] = agentsIn(shown()[0]);
    assert.equal(canStop, undefined);
    await assert.rejects(request('chat.stopChild', { sessionKey: 'main', childId: id }), /does not let DRAM stop/);
});

test('a question of a subagent says who asks and where, and can come after the turn', async (t) => {
    const questions = [];
    const { chat, shown, until } = chatWith(t, { askUser: async (question) => { questions.push(question); return 'once'; } });
    await chat('sub-ask both', 'r1');
    await until(() => shown().length === 2 && shown()[1].content);
    assert.equal(questions[0].message, 'The subagent "Tester" of Fake wants to: Delete files');
    assert.equal(questions[0].detail, `In the folder ${OTHER_FOLDER}\n\n$ rm -rf door`);
    assert.equal(questions[0].sessionKey, 'main');
    assert.match(wordsOf(agentsIn(shown()[0])[0]), /"optionId":"once"/);
    assert.equal(questions[1].message, 'Fake wants to: Delete files', 'the agent itself may ask too');
    assert.match(shown()[1].content, /"optionId":"once"/);
});

test('stopping a subagent answers its question, and stopping the chat does not', async (t) => {
    let signal;
    const { chat, shown, request, until } = chatWith(t, { askUser: (_question, abort) => { signal = abort; return new Promise((resolve) => { abort.addEventListener('abort', () => resolve(null)); }); } });
    await chat('sub-ask', 'r1');
    while (!signal) await pause(20);
    await request('chat.abort', { sessionKey: 'main' });
    assert.equal(signal.aborted, false);
    await request('chat.stopChild', { sessionKey: 'main', childId: agentsIn(shown()[0])[0].id });
    assert.equal(signal.aborted, true);
    await until(() => /cancelled/.test(wordsOf(agentsIn(shown()[0])[0])));
});

test('news that does not fit changes no other session', async (t) => {
    const { chat, shown, same } = chatWith(t);
    await chat('sub-odd');
    const [first, deep, ...others] = agentsIn(shown()[0]);
    assert.deepEqual([others, first.title, first.parent, deep.title, deep.parent], [[], 'Own name', undefined, 'Deep', first.id]);
    assert.deepEqual(first.parts, [{ type: 'mail', id: 'x', way: 'from', who: '', text: 'Who said this?' }]);
    assert.equal(rowLabel(first, false), 'Subagent: Own name', 'a state that DRAM does not know');
    assert.equal(shown()[0].content, '');
    await same();
});

test('when the agent breaks off, nobody says that its subagent still works', async (t) => {
    const { chat, shown, until } = chatWith(t);
    await chat('sub-crash');
    await until(() => labels(shown()[0])[0] === 'Subagent: Tester, not known if it still works');
    assert.equal(agentsIn(shown()[0])[0].canStop, undefined);
});

test('an old chat shows its subagents as history, until the agent says how they stand now', async (t) => {
    const old = chatWith(t, { saved: { main: 'old' }, options: { subagents: 'old' } });
    const [child, other] = agentsIn((await old.history()).at(-1));
    assert.deepEqual([child.state, child.canStop, rowLabel(child, false), rowLabel(other, false), other.canStop], ['', undefined, 'Subagent: Tester', 'Subagent: Old, finished', undefined]);
    await assert.rejects(old.request('chat.stopChild', { sessionKey: 'main', childId: child.id }), /does not let DRAM stop/);

    const alive = chatWith(t, { saved: { main: 'old' }, options: { subagents: 'alive' } });
    const now = async () => agentsIn((await alive.history()).at(-1))[0];
    while ((await now()).state !== 'running') await pause(20);
    assert.equal((await now()).canStop, true);
});

test('a subagent comes back from a file without a state that nobody can know', async () => {
    const agent = { type: 'agent', id: 'c', title: 'T', state: 'running', canStop: true, parts: [{ type: 'text', text: 'Hi' }] };
    assert.deepEqual(readParts(JSON.parse(JSON.stringify([agent]))), [agent]);
    assert.deepEqual(readParts([{ ...agent, parts: [agent, null] }])[0].parts, [], 'nothing goes deeper');
    assert.deepEqual(readParts([{ ...agent, title: undefined }]), []);
    assert.deepEqual(restParts([agent]), [{ type: 'agent', id: 'c', title: 'T', state: 'unknown', parts: agent.parts }]);

    const files = createChatFiles(path.join(tmpdir(), `dram-subagents-${process.pid}`));
    await files.save('x', [{ role: 'assistant', content: '', parts: [agent] }]);
    assert.deepEqual((await files.load('x'))[0].parts[0].state, 'unknown');
    await files.save('x', []);
});

test('a subagent that says very much keeps its newest work', () => {
    let parts = changePart([], { put: { type: 'agent', id: 'c', title: '', state: 'running', parts: [] } });
    const say = (text, messageId) => { parts = changePart(parts, { type: 'agent', id: 'c', news: { text, messageId } }); };
    say('a'.repeat(60_000), 'a');
    say('b'.repeat(60_000), 'b');
    assert.deepEqual([parts[0].parts.length, parts[0].parts[0].text[0], parts[0].shortened], [1, 'b', true]);
    say('c'.repeat(150_000), 'b');
    assert.equal(parts[0].parts[0].text.length, 100_000);
    const same = changePart(parts, { put: { type: 'agent', id: 'c', title: '', state: 'running', parts: [] } });
    assert.equal(same, parts, 'news without news');
    assert.equal(changePart(parts, { type: 'agent', id: 'gone', news: { text: 'x' } }), parts);
});

test('the rows are in the order of who started whom', () => {
    const agent = (id, parent) => ({ type: 'agent', id, title: id, state: '', parts: [], ...(parent ? { parent } : {}) });
    const order = (...rows) => inTree(rows).map(({ part, depth }) => `${part.id}${depth}`);
    assert.deepEqual(order(agent('a'), agent('b'), agent('c', 'a'), agent('d', 'c'), agent('e', 'gone')), ['a0', 'c1', 'd2', 'b0', 'e0']);
});
