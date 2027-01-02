/** What a turn changed, in the interface: the button under a reply, the words, and the saved chat. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { register } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import './helpers/fake-page.mjs';

register('./helpers/app-paths.mjs', import.meta.url);
Object.assign(globalThis.window, { dram: { socket: { send() { } }, util: {}, storage: { get: async () => null } } });
globalThis.CustomEvent ??= class { };

const { state } = await import('../runtime/renderer/modules/state.js');
const { beginTurn, endTurns } = await import('../runtime/renderer/modules/turns.js');
const { initChanges, noteChanges, noteCopying, noteCut } = await import('../runtime/renderer/modules/changes.js');
const { handleAgentEvent, handleChatEvent } = await import('../runtime/renderer/modules/chat-handler.js');
const { expectHistory, showHistory } = await import('../runtime/renderer/modules/chat-history.js');
const { inReadingOrder, reportedFiles } = await import('../runtime/shared/changed-files.js');
const { keptText, noteText, resultText, turnText, undoPlan } = await import('../runtime/renderer/modules/changes-text.js');
const { createChatFiles } = await import('../runtime/main/engine/backends/chat-files.js');
const { elements } = await import('../runtime/renderer/modules/elements.js');
const { Node } = await import('./helpers/fake-page.mjs');

const last = () => state.sessions[0].messages.at(-1);
function begin() {
    elements.messages = new Node();
    state.sessions = [{ id: 'a', name: 'a', messages: [], localProviderRequests: {}, localModelUsage: {} }];
    state.currentSessionId = 'a';
    state.sessionKey = 'a';
}
const reply = (runId, text) => {
    handleChatEvent({ runId, sessionKey: 'a', state: 'delta', message: { role: 'assistant', content: [{ type: 'text', text }] } });
    handleChatEvent({ runId, sessionKey: 'a', state: 'final', message: { role: 'assistant', content: [{ type: 'text', text }] } });
};

test('the changes go to the reply of their turn, also after a newer one', () => {
    begin();
    reply('r1', 'one');
    reply('r2', 'two');
    noteChanges({ chatId: 'a', id: 'r1', files: 2 });
    const [first, second] = state.sessions[0].messages;
    assert.deepEqual(first.changes, { id: 'r1', files: 2 });
    assert.equal(second.changes, undefined);
    noteChanges({ chatId: 'gone', id: 'r1', files: 2 });
});

test('a turn without a word gets a note, and a problem counts only what the agent reported', () => {
    begin();
    noteChanges({ chatId: 'a', id: 'r1', files: 1 });
    assert.deepEqual([last().role, last().content, last().changes], ['note', 'The agent said nothing, but changed 1 file.', { id: 'r1', files: 1 }]);

    reply('r2', 'talk');
    noteChanges({ chatId: 'a', id: 'r2', files: 0, problem: 'No git.' });
    assert.equal(last().changes, undefined, 'nothing to show');
    handleAgentEvent({ stream: 'tool', runId: 'r3', sessionKey: 'a', data: { toolCallId: 't', name: 'edit', diffs: [{ path: '/w/a', oldText: 'x', newText: 'y' }] } });
    const { parts } = last();
    parts.push({ type: 'diff', toolId: 't', path: '/w/a', oldText: 'x', newText: 'y' });
    noteChanges({ chatId: 'a', id: 'r3', files: 0, problem: 'No git.' });
    assert.deepEqual(last().changes, { id: 'r3', files: 1, problem: 'No git.' });
});

test('a turn that was cut off gets a note with its changes, and the earlier replies stay as they are', () => {
    begin();
    reply('r1', 'one');
    noteCut({ chatId: 'gone', id: 'r2', files: 1 });
    assert.equal(state.sessions[0].messages.length, 1);
    noteCut({ chatId: 'a', id: 'r2', files: 3 });
    assert.deepEqual([last().role, last().changes, state.sessions[0].messages[0].changes], ['note', { id: 'r2', files: 3 }, undefined]);
    assert.match(last().content, /^DRAM closed during the last turn\. 3 files changed .* your own changes\.$/);
});

test('the news never overtakes the reply that it is about', async () => {
    begin();
    let tell;
    window.dram.changes = { onTurn: (callback) => { tell = callback; }, onCopying() { }, takeCut: async () => [] };
    initChanges();
    // As listeners.ts does with each frame.
    const arrived = import('../runtime/renderer/modules/socket.js').then(() => reply('r1', 'one'));
    tell({ chatId: 'a', id: 'r1', files: 2 });
    await arrived;
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(state.sessions[0].messages.map(({ content, changes }) => [content, changes?.files]), [['one', 2]]);
});

test('the chat says that it waits for the copy, and then works as before', (t) => {
    begin();
    const status = new Node();
    t.mock.method(Node.prototype, 'querySelector', (selector) => (selector === '.typing-status' ? status : null));
    t.after(() => endTurns());
    beginTurn({ requestId: 'q', runId: 'r1', sessionId: 'a', agentName: 'Agent' });
    noteCopying({ chatId: 'a', id: 'r1', isCopying: true });
    assert.match(status.innerHTML, /Copying the folder first/);
    noteCopying({ chatId: 'a', id: 'r1', isCopying: false });
    assert.equal(status.innerHTML, 'Working');
    noteCopying({ chatId: 'a', id: 'gone', isCopying: true });
    assert.equal(status.innerHTML, 'Working');
});

test('an engine\'s own history does not take the changes away', () => {
    begin();
    reply('r1', 'one');
    noteChanges({ chatId: 'a', id: 'r1', files: 2 });
    expectHistory();
    showHistory([{ role: 'user', content: 'go' }, { role: 'assistant', content: 'one', parts: [{ type: 'thought', text: 'hm' }, { type: 'text', text: 'one' }] }]);
    assert.deepEqual(last().changes, { id: 'r1', files: 2 });
    assert.equal(last().parts.length, 2);
});

test('the saved chat keeps the changes, and only what belongs there', async (t) => {
    const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'dram-changes-'));
    t.after(() => fs.rm(folder, { recursive: true, force: true }));
    const files = createChatFiles(folder);
    await files.save('a', [
        { role: 'assistant', content: 'x', changes: { id: 'r1', files: 2, problem: 'p', extra: 1 } }, { role: 'note', content: 'y', changes: { id: 5 } }
    ]);
    assert.deepEqual(await files.load('a'), [{ role: 'assistant', content: 'x', changes: { id: 'r1', files: 2, problem: 'p' } }, { role: 'note', content: 'y' }]);
});

test('words for the panel', () => {
    const file = (name, kind = 'changed') => ({ path: name, kind });
    assert.deepEqual(inReadingOrder(['yarn.lock', 'src/b.ts', 'dist/a.js', 'src/a.ts'].map((name) => file(name))).map((each) => each.path), ['src/a.ts', 'src/b.ts', 'dist/a.js', 'yarn.lock']);
    assert.equal(undoPlan([file('a', 'added'), file('b', 'deleted'), file('c')]), 'Delete a\nBring back b\nRestore c');
    assert.equal(resultText({ done: ['a'], left: [{ path: 'b', why: 'It changed.' }] }, 'undone'), '1 file undone.\nLeft as it is: b. It changed.');
    assert.equal(resultText({ done: [], left: [] }, 'undone'), 'No file was changed.');
    assert.deepEqual([keptText(0, 1), keptText(2, 3), keptText(1, 1), keptText(3, 3)], ['You looked at 0 of 1 file.', 'You looked at 2 of 3 files.', 'You looked at the file.', 'You looked at all 3 files.']);
    const at = new Date(2027, 0, 5, 9, 7).getTime();
    assert.equal(turnText({ id: 'r', at, files: 1 }, new Date(2027, 0, 5)), 'Today 09:07, 1 file');
    assert.equal(turnText({ id: 'r', at, files: 3 }, new Date(2027, 0, 6)), '05/01/2027 09:07, 3 files');
    assert.equal(noteText('a.ts', { type: 'added', text: 'let x', after: 4 }, ' why? '), 'In a.ts, line 4:\n> let x\nwhy?');
    assert.match(noteText('a.ts', { type: 'removed', text: 'y'.repeat(900), before: 2 }, 'n'), /removed line 2:\n> y{300}\.\.\.\nn$/);
});

test('the agent\'s own report is put together for each file', () => {
    const diff = (oldText, newText, extra) => ({ type: 'diff', toolId: 't', path: '/w/a', oldText, newText, ...extra });
    const [file, ...others] = reportedFiles([{ type: 'text', text: 'x' }, diff('a\nold', 'a\nnew'), diff(null, 'all', { shortened: true })]);
    assert.equal(others.length, 0);
    assert.equal(file.isCut, true);
    assert.deepEqual(file.lines.map(({ type, text }) => [type, text]), [['removed', 'old'], ['added', 'new'], ['gap', ''], ['removed', ''], ['added', 'all']].filter(([type, text]) => type !== 'removed' || text));
    assert.deepEqual(reportedFiles(undefined), []);
});
