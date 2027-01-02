/** Plans with an id, from the agent to the words of their row: lists of steps, written plans, and notes on them. */
import assert from 'node:assert/strict';
import test from 'node:test';

import { chatWith, page } from './helpers/acp-page.mjs';
import { DOOR_PLAN } from './helpers/fake-acp-plans.mjs';
import { isRow, readParts } from '../runtime/shared/message-parts.js';

const { planLines, planNote, planTitle } = await import('../runtime/renderer/modules/plan-text.js');
const { rowHint } = await import('../runtime/renderer/modules/row-text.js');
const { workLabel, workText } = await import('../runtime/renderer/modules/work-text.js');
const { rowBody, rowLabel } = page;
const FILE = process.platform === 'win32' ? 'C:\\w\\plan.md' : '/w/plan.md';
const plansOf = ({ parts = [] }) => parts.filter(({ type }) => type === 'plan');

test('a list of steps with an id is the same checklist as before', async (t) => {
    const { chat, shown, same } = chatWith(t);
    await chat('plan-steps');
    const [plan] = plansOf(shown()[0]);
    assert.deepEqual(plan, { type: 'plan', id: 'p', entries: [{ content: 'Step 1', status: 'completed' }, { content: 'Step 2', status: 'completed' }] });
    assert.equal(isRow(plan), false);
    assert.equal(workLabel(shown()[0].parts), 'plan');
    assert.equal(workText([plan], true), '[PLAN]\n  [x] Step 1\n  [x] Step 2');
    await same();
});

test('a written plan has a row, and each reply keeps the plan as it was then', async (t) => {
    const { chat, shown, same } = chatWith(t);
    await chat('plan-write', 'r1');
    const first = { type: 'plan', id: 'p', entries: [], text: DOOR_PLAN, path: FILE };
    assert.deepEqual(plansOf(shown()[0]), [first]);
    assert.equal(rowLabel(first, false), 'Plan: Mend the door');
    assert.equal(workText([first], true), '[WRITTEN PLAN] Plan: Mend the door');
    assert.equal(workLabel(shown()[0].parts), '', 'the row is there already');

    await chat('plan-same', 'r2');
    assert.deepEqual(plansOf(shown()[1]), [], 'the same plan is not shown twice');
    await chat('plan-write # Other', 'r3');
    assert.deepEqual([plansOf(shown()[0])[0].text, plansOf(shown()[2])[0].text], [DOOR_PLAN, '# Other']);

    await chat('plan-remove', 'r4');
    assert.deepEqual(shown().map((message) => plansOf(message).map(({ isWithdrawn }) => Boolean(isWithdrawn))), [[false], [], [true], []]);
    assert.equal(rowLabel(plansOf(shown()[2])[0], false), 'Plan (taken back): Other');
    await same();
});

test('a written plan can turn into steps, come after the turn, or be broken', async (t) => {
    const { chat, shown, until, same } = chatWith(t);
    await chat('plan-turn', 'r1');
    assert.deepEqual(plansOf(shown()[0]), [{ type: 'plan', id: 'p', entries: [{ content: 'Step 1', status: 'pending' }] }]);
    await chat('plan-late', 'r2');
    await until(() => shown().length === 3 && !shown()[2].streaming);
    assert.equal(plansOf(shown()[2])[0].text, '# A late plan');
    await chat('plan-broken', 'r3');
    assert.deepEqual(plansOf(shown()[3]), [{ type: 'plan', id: 'p', entries: [], text: 'Fine' }], 'a relative path says nothing');
    assert.notEqual(shown()[3].content, '_There was no reply._');
    await same();
});

test('a written plan comes back from a file', () => {
    const plan = { type: 'plan', id: 'p', entries: [], text: DOOR_PLAN, path: FILE, isWithdrawn: true };
    assert.deepEqual(readParts(JSON.parse(JSON.stringify([plan]))), [plan]);
    assert.deepEqual(readParts([{ type: 'plan', text: 'no id', entries: [] }]), []);
});

test('the lines of a plan keep their numbers, and a note quotes one', () => {
    const lines = planLines(DOOR_PLAN.replaceAll('\n', '\r\n'));
    assert.deepEqual(lines.map(({ number }) => number), [1, 3, 4, 6]);
    assert.equal(lines[3].text, '```sh\nnpm run oil\n\nnpm test\n```');
    assert.deepEqual(planLines('```\nopen'), [{ number: 1, text: '```\nopen' }]);

    const plan = { type: 'plan', id: 'p', entries: [], text: DOOR_PLAN };
    assert.equal(planNote(plan, lines[1], ' Why? '), 'In your plan, line 3:\n> 1. Look at the **hinge**\nWhy?');
    assert.equal(planNote({ ...plan, path: FILE }, lines[3], 'No').split('\n')[0], `In the plan ${FILE}, line 6:`);
    assert.equal(planTitle({ ...plan, text: '\n- **Do** `it`' }), 'Do it');
    assert.equal(planTitle({ ...plan, text: 'x'.repeat(300) }).length, 100);
    assert.equal(rowLabel({ ...plan, text: '' }, true), 'Plan');
    assert.equal(rowBody({ ...plan, text: '' }), '');
    assert.match(rowHint({ ...plan, path: FILE }), /Press a line number.*plan\.md/);
});
