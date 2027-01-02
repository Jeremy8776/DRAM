/** What the user sees of a team: the words, the plan that can be changed, and the board, in a real window. */
import assert from 'node:assert/strict';
import test from 'node:test';

import { columnOf, freeId, nowDoing, resultLine, teamLine, withoutTask } from '../runtime/renderer/modules/team-text.js';
import { cannotRun, runInElectron } from './helpers/electron-run.mjs';

const task = (state, more = {}) => ({ state, tokens: null, files: 0, ...more });

test('a task stands where the user looks for it', () => {
    assert.equal(columnOf(task('stuck'), false), 'needs');
    assert.equal(columnOf(task('working'), true), 'needs', 'its agent asks something');
    assert.equal(columnOf(task('working'), false), 'working');
    assert.equal(columnOf(task('joining'), false), 'working');
    const tasks = [task('done', { tokens: 1200 }), task('working', { tokens: 300 }), task('stuck'), task('waiting')];
    assert.equal(teamLine({ tasks }, () => false), '1 of 4 tasks done · 1 at work · 1 needs you · 1,500 tokens');
    assert.equal(resultLine({ files: 1, tokens: null }), '1 file changed');
});

test('the line of an agent at work is the last thing it did', () => {
    const say = (content, parts) => [{ role: 'assistant', content, parts }];
    assert.equal(nowDoing([{ role: 'user', content: 'Go' }]), 'Starts');
    assert.equal(nowDoing(say('First\n\nNow the doors\n')), 'Now the doors');
    assert.equal(nowDoing(say('x', [{ type: 'tool', name: 'run', title: 'npm test' }])), 'npm test');
    assert.equal(nowDoing(say('a'.repeat(500))).length, 120);
});

test('taking a task out keeps the order of the others', () => {
    const tasks = [{ id: '1', after: [] }, { id: '2', after: ['1'] }, { id: '3', after: ['2'] }];
    assert.deepEqual(withoutTask(tasks, '2'), [{ id: '1', after: [] }, { id: '3', after: ['1'] }]);
    assert.equal(freeId([{ id: '1' }, { id: '3' }]), '4');
    assert.equal(freeId([{ id: '2' }]), '3');
});

test('the user starts a team, changes its plan and follows the board', { skip: cannotRun }, async () => {
    const seen = await runInElectron('team-page-electron.mjs');
    const { asking, noGoal, draft, more, started, board, blocked, done } = seen;
    assert.equal(asking.dialog.title, 'Start a team');
    assert.deepEqual(asking.dialog.ticks.slice(0, 2), ['ONE', 'TWO'], 'an agent without a folder is not offered');
    assert.equal(noGoal.dialog.status, 'Write the goal first.');

    const [, request] = draft.asked.find(([name]) => name === 'start');
    assert.deepEqual([request.goal, request.folder, request.leadId, request.workers, request.limit, request.isPlanned], ['A shop', '/w', 'one', ['one'], 3, true], 'only the agent of the chat is chosen at first');
    assert.deepEqual(draft.titles, ['Doors <b>x</b>', 'Roof']);
    assert.deepEqual(more.titles, ['Doors, changed', 'Roof', ''], 'a new task takes nothing away that was typed');
    const [, , tasks] = started.asked.find(([name]) => name === 'run');
    assert.deepEqual(tasks.map(({ id, title, after }) => [id, title, after]), [['1', 'Doors, changed', []], ['2', 'Roof', ['1']]]);

    assert.deepEqual(board.columns, { Working: ['Doors, changed'], Waiting: ['Roof'] });
    assert.ok(board.tabs.every((name) => !name.includes('Doors')), 'a worker takes no tab');
    assert.ok(board.list.some((words) => words.includes('in a team')), 'it is in the list of chats');
    assert.deepEqual(board.sent, ['DO THE DOORS']);
    assert.match(board.words, /After: Doors, changed/);

    assert.deepEqual(blocked.columns, { 'Needs you': ['Doors, changed'], Waiting: ['Roof'] });
    assert.match(blocked.words, /The same lines changed/);
    assert.ok(['Open chat', 'Try again', 'Count as done'].every((each) => blocked.buttons.includes(each)));
    assert.deepEqual(done.columns, { Done: ['Doors, changed', 'Roof'] });
    assert.ok(done.buttons.includes('Bring back'));
    assert.ok(seen.wide.across > 1, 'a wide panel has columns beside each other');
    for (const [name, { over = [] }] of Object.entries(seen)) assert.deepEqual(over, [], `${name} fits in the panel`);
    assert.deepEqual(seen.problems, []);
});
