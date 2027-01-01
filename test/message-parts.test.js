/** The record of a reply: how pieces are merged, what is cut, and what a file may hold. */
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { createChatFiles } from '../runtime/main/engine/backends/chat-files.js';
import { addText, addThought, addTool, cutReport, hasWork, readParts, readToolData, setPlan } from '../runtime/shared/message-parts.js';

const tools = (...reports) => reports.reduce((parts, report) => addTool(parts, report), []);
const diff = (oldText, newText, file = '/w/a') => ({ path: file, oldText, newText });
const outline = (parts) => parts.map((part) => `${part.type}:${part.text ?? part.id ?? part.toolId ?? part.entries.length}`);

test('text and thoughts grow until something else happens', () => {
    let parts = addThought(addThought([], 'Let me '), 'see');
    parts = addText(addText(parts, 'One'), ' two');
    parts = addTool(parts, { id: 't', name: 'look' });
    parts = addText(addText(parts, '\n\nThree'), '\nfour');
    assert.deepEqual(outline(parts), ['thought:Let me see', 'text:One two', 'tool:t', 'text:Three\nfour']);
    assert.deepEqual(outline(addText(addText([], 'a', 'm1'), '\n\nb', 'm2')), ['text:a', 'text:b'], 'a new message of the agent is a new part');
    assert.equal(addText(parts, ''), parts);
});

test('a tool keeps one place, whatever order its updates come in', () => {
    const parts = tools(
        { id: 'b', name: 'tool', status: 'running', output: 'early' },
        { id: 'a', name: 'Look', status: 'running' },
        { id: 'b', name: 'Build', title: 'Build it', status: 'pending', locations: [{ path: '/w/a', line: 3 }] },
        { id: 'a', status: 'completed' },
        { id: 'b', title: 'Build all', status: 'failed' }
    );
    assert.deepEqual(parts, [
        { type: 'tool', id: 'b', name: 'Build', status: 'failed', output: 'early', title: 'Build all', locations: [{ path: '/w/a', line: 3 }] },
        { type: 'tool', id: 'a', name: 'Look', status: 'completed' }
    ]);
    assert.equal(addTool(parts, { id: 'a', status: 'completed' }), parts, 'nothing new');
    assert.equal(addTool(parts, { id: 'a', status: 'failed' })[0], parts[0], 'the other part stays the same object');
});

test('changes follow their tool, and a newer report replaces them', () => {
    let parts = tools({ id: 'a', name: 'edit', diffs: [diff('1', '2'), diff(null, 'x', '/w/b')] }, { id: 'b', name: 'look' });
    assert.deepEqual(outline(parts), ['tool:a', 'diff:a', 'diff:a', 'tool:b']);
    parts = addTool(parts, { id: 'a', status: 'completed' });
    assert.equal(parts.length, 4, 'a report without changes leaves them');
    parts = addTool(parts, { id: 'a', diffs: [diff('1', '3')] });
    assert.deepEqual(outline(parts), ['tool:a', 'diff:a', 'tool:b']);
    assert.equal(parts[1].newText, '3');
});

test('a plan takes the place of the one before, and an empty one removes it', () => {
    const entry = (status) => [{ content: 'Look', status, priority: 'high' }];
    const parts = addText(setPlan([], entry('pending')), 'Hi');
    const later = setPlan(parts, entry('completed'));
    assert.deepEqual(later, [{ type: 'plan', entries: [{ content: 'Look', status: 'completed' }] }, parts[1]]);
    assert.deepEqual(outline(setPlan(later, [])), ['text:Hi']);
    assert.equal(hasWork(later), true);
    assert.equal(hasWork([parts[1]]), false);
});

test('an engine that sends only names and states still gives proper tools', () => {
    const events = [
        { name: 'read', status: 'running', path: '/w/a' }, { name: 'read', status: 'running', path: '/w/b' },
        { name: 'read', status: 'completed', path: '/w/a' }, { tool: 'web', phase: 'start' }, { toolName: 'web', phase: 'result', isError: true },
        { name: 'web', phase: 'start' }
    ];
    const parts = tools(...events.map(readToolData));
    assert.deepEqual(parts.map(({ id, name, status, locations }) => [id, name, status, locations?.[0].path]), [
        ['no-id-1', 'read', 'completed', '/w/a'], ['no-id-2', 'read', 'running', '/w/b'], ['no-id-3', 'web', 'failed', undefined], ['no-id-4', 'web', 'running', undefined]
    ]);
    assert.equal(readParts(parts).length, 4);
    const called = tools(
        readToolData({ phase: 'start', name: 'exec', toolCallId: 'x', args: { command: 'ls' } }),
        readToolData({ phase: 'result', name: 'exec', toolCallId: 'x', result: { content: [{ type: 'text', text: 'a.txt' }] } })
    );
    assert.deepEqual(called, [{ type: 'tool', id: 'x', name: 'exec', status: 'completed', command: 'ls', output: 'a.txt' }]);
});

test('what is too long is cut and says so, and cutting again changes nothing', () => {
    const lines = Array.from({ length: 20_000 }, (_, i) => `line ${i}`);
    const changed = lines.with(9_000, 'new line');
    const report = cutReport({ id: 't', title: 'x'.repeat(2_000), output: `START${'x'.repeat(50_000)}END`, diffs: [diff(lines.join('\n'), changed.join('\n')), diff('a', 'b')] });
    assert.ok(report.output.length <= 10_000 && report.title.length <= 500);
    assert.match(report.output, /^START[^]*characters left out[^]*END$/);
    assert.equal(report.shortened, true);
    assert.deepEqual(report.diffs, [{ path: '/w/a', oldText: 'line 9000', newText: 'new line', shortened: true }, diff('a', 'b')]);
    const whole = cutReport({ diffs: [diff(null, 'y'.repeat(200_000))] });
    assert.ok(whole.diffs[0].newText.length <= 50_000);
    assert.equal(whole.diffs[0].oldText, null);
    for (const cut of [report, whole]) assert.deepEqual(cutReport(cut), cut);
    const thought = addThought(addThought([], 'a'.repeat(60_000)), 'end')[0];
    assert.deepEqual([thought.text.length, thought.text.slice(-4), thought.shortened], [50_000, 'aend', true]);
});

test('a reply with very much work drops the oldest results, and keeps every step', () => {
    const parts = tools(...Array.from({ length: 60 }, (_, i) => ({ id: `t${i}`, name: 'run', output: String(i).padEnd(10_000) })));
    assert.equal(parts.length, 60);
    assert.deepEqual([parts[0].output, parts[0].shortened, parts.at(-1).shortened], [undefined, true, undefined]);
    assert.ok(parts.reduce((sum, { output }) => sum + (output?.length ?? 0), 0) <= 300_000);
});

test('a chat file holds the work, and files from before or after this version still open', async (t) => {
    const folder = await mkdtemp(path.join(tmpdir(), 'dram-parts-'));
    t.after(() => rm(folder, { recursive: true }));
    const files = createChatFiles(folder);
    const parts = addText(tools({ id: 'a', name: 'edit', status: 'completed', diffs: [diff('1', '2')] }), 'Done');
    await files.save('chat', [{ role: 'user', content: 'go' }, { role: 'assistant', content: 'Done', parts }, { role: 'assistant', content: 'Hi', parts: [{ type: 'text', text: 'Hi' }] }]);
    assert.deepEqual(await files.load('chat'), [{ role: 'user', content: 'go' }, { role: 'assistant', content: 'Done', parts }, { role: 'assistant', content: 'Hi' }]);

    const [name] = await readdir(folder);
    const write = (messages) => writeFile(path.join(folder, name), JSON.stringify({ sessionKey: 'chat', messages }));
    await write([{ role: 'assistant', content: 'old' }]);
    assert.deepEqual(await files.load('chat'), [{ role: 'assistant', content: 'old' }]);
    const odd = [{ type: 'hologram', x: 1 }, { type: 'tool', id: 'a' }, { type: 'diff', toolId: 'a', path: '/w/a', oldText: 5, newText: '' }, { type: 'plan', entries: 'x' }, null, 'x'];
    await write([{ role: 'assistant', content: 'new', parts: [...odd, { ...parts[0], extra: 1, locations: [{ path: '/w/a', line: -1 }, {}] }] }, { role: 'assistant', content: 'bad', parts: 'x' }]);
    assert.deepEqual(await files.load('chat'), [{ role: 'assistant', content: 'new', parts: [{ ...parts[0], locations: [{ path: '/w/a' }] }] }, { role: 'assistant', content: 'bad' }]);
    assert.doesNotMatch(await readFile(path.join(folder, name), 'utf8'), /undefined/);
});
