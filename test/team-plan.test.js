/** The plan that a lead writes, and how an agent says that its task is done. */
import assert from 'node:assert/strict';
import test from 'node:test';

import { lastWords, problemOf, readPlan, readReport } from '../runtime/shared/team-plan.js';
import { planText, reviewText, taskText } from '../runtime/main/teams/team-words.js';

const AGENTS = [{ id: 'one', name: 'One' }, { id: 'two', name: 'Two' }];
const plan = (tasks, marks = '````') => `Here is the plan.\n\n${marks}team\n${typeof tasks === 'string' ? tasks : JSON.stringify(tasks, null, 2)}\n${marks}\n`;

test('a plan is read, with agents by name or id, and the last one counts', () => {
    const { tasks } = readPlan(`${plan([{ title: 'Old' }])}\nBetter:\n${plan([
        { id: 'a', title: 'Make  the\npage', details: 'With code:\n```js\nx\n```', agent: 'TWO', after: [] },
        { id: 'b', title: 'Test it', details: 'All of it.', agent: 'one', after: ['a', 'a'] }
    ])}`, AGENTS);
    assert.deepEqual(tasks, [
        { id: 'a', title: 'Make the page', details: 'With code:\n```js\nx\n```', engineId: 'two', after: [] },
        { id: 'b', title: 'Test it', details: 'All of it.', engineId: 'one', after: ['a'] }
    ]);
});

test('unknown agents get the work in turn, and a missing id is made', () => {
    const { tasks } = readPlan(plan([{ title: 'x' }, { title: 'y', agent: 'nobody' }, { title: 'z' }], '```'), AGENTS);
    assert.deepEqual(tasks.map(({ id, engineId }) => [id, engineId]), [['1', 'one'], ['2', 'two'], ['3', 'one']]);
});

test('no plan, or one that cannot run, says so', () => {
    assert.equal(readPlan('I will make a team of agents.', AGENTS), null);
    assert.match(readPlan(plan('[{ oops'), AGENTS).problem, /cannot? read|can read/);
    assert.match(readPlan(plan('{}'), AGENTS).problem, /not a list/);
    assert.match(readPlan(plan([]), AGENTS).problem, /no task/);
    assert.match(readPlan(plan([{ id: 'a', title: 'A', after: ['b'] }, { id: 'b', title: 'B', after: ['a'] }]), AGENTS).problem, /never start/);
    assert.match(readPlan(plan([{ id: 'a', title: 'A', after: ['x'] }]), AGENTS).problem, /not there/);
    assert.match(readPlan(plan(Array.from({ length: 13 }, () => ({ title: 'many' }))), AGENTS).problem, /12 tasks/);
});

test('a task cannot go to an agent outside the team', () => {
    assert.match(problemOf([{ id: 'a', title: 'A', details: '', engineId: 'three', after: [] }], ['one']), /no agent of this team/);
});

test('the report is the last line about the team, in the ways that agents write it', () => {
    assert.deepEqual(readReport('Done.\n\nTEAM: done - added the page'), { isDone: true, summary: 'added the page' });
    assert.deepEqual(readReport('**TEAM: stuck** - which colour?'), { isDone: false, summary: 'which colour?' });
    assert.deepEqual(readReport('TEAM: stuck - wait\nI found it.\nteam: Done. All tests pass.'), { isDone: true, summary: 'All tests pass.' });
    assert.equal(readReport('The team is done.'), null);
    assert.equal(lastWords('First.\n\nI made\nthe page.'), 'I made the page.');
});

test('each agent hears the goal, its own task, and what the tasks before it did', () => {
    const task = (id, after = [], more = {}) => ({ id, title: `Task ${id}`, details: `Do ${id}.`, engineId: 'one', after, summary: '', ...more });
    const team = { goal: 'Make a shop\nwith a cart', tasks: [task('a', [], { summary: 'made the list' }), task('b', ['a']), task('c')] };
    const text = taskText(team, team.tasks[1]);
    assert.match(text, /> Make a shop\n> with a cart/);
    assert.match(text, /Do b\./);
    assert.match(text, /- Task a: made the list/);
    assert.match(text, /Leave them alone:\n- Task c\n/);
    assert.match(reviewText(team), /- Task b: no report/);
    // The example in the order is itself a plan that DRAM can read.
    assert.equal(readPlan(planText('x', ['One'], 3), AGENTS).tasks.length, 2);
});
