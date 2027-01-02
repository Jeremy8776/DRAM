/** What the user sees of a team: the words, the plan that can be changed, and the board, in a real window. */
import assert from 'node:assert/strict';
import test from 'node:test';

import { asSentence, columnOf, freeId, nowDoing, phaseText, resultLine, teamAbout, teamLine, timeText, withoutTask, withReadableReport } from '../runtime/renderer/modules/team-text.js';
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

test('the marks that are for DRAM do not stand where the user reads', () => {
    const say = (content) => [{ role: 'assistant', content }];
    assert.equal(nowDoing(say('The hours are in.\n\nTEAM: done - wrote them')), 'The hours are in.');
    for (const code of ['````', '````team\n[\n  {', '```js\nlet a;\n```\n']) assert.equal(nowDoing(say(`A plan:\n${code}`)), 'A plan:');
    assert.equal(nowDoing(say('```js\nlet a;\n```\nThen the door')), 'Then the door');
    assert.equal(nowDoing(say('**TEAM: stuck - x**')), 'Works');
    assert.equal(withReadableReport('The hours are in.\n\nTEAM: done - wrote hours.json'), 'The hours are in.\n\n**Task done:** Wrote hours.json');
    assert.equal(withReadableReport('TEAM: stuck - which colour?\n'), '**Needs you:** Which colour?');
    assert.equal(withReadableReport('TEAM: done'), '**Task done**');
    for (const same of ['End with this:\nTEAM: done - x\nThen stop.', 'My team: done for today', 'Nothing']) assert.equal(withReadableReport(same), same);
    assert.deepEqual(['wrote it', 'hours.html shows it', 'npm', 'Ready', 'iPhone page', '3 doors', ''].map(asSentence), ['Wrote it', 'hours.html shows it', 'Npm', 'Ready', 'iPhone page', '3 doors', '']);
});

test('a team says in a few words how it stands', () => {
    const about = (phase, more = {}) => teamAbout({ phase, isBrought: false, tasks: [task('done'), task('stuck')], ...more });
    assert.deepEqual([about('draft'), about('running'), about('paused'), about('done'), about('done', { isBrought: true })],
        ['The plan waits for you', '1 of 2 tasks done', 'Paused · 1 of 2 tasks done', 'Ready to bring back', 'In your project']);
    assert.match(phaseText({ phase: 'done', isBrought: false }), /bring it back/);
    assert.match(phaseText({ phase: 'done', isBrought: true }), /in your project/);
    assert.equal(timeText({ state: 'stuck', startedAt: 1000, endedAt: null }, 9000), '', 'DRAM closed, and nobody knows when it ended');
    assert.equal(timeText({ state: 'working', startedAt: 1000, endedAt: null }, 9000), '8 s');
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
    assert.deepEqual(board.list.filter((words) => words.includes('in a team')), [], 'nor a row, because it needs nobody');
    assert.ok(board.list.some((words) => words.includes('0 of 2 tasks done')), 'the lead stands for the team');
    assert.match(seen.starting.words, /Starts/);
    assert.doesNotMatch(seen.starting.words, /The words of the lead/);
    assert.deepEqual(board.sent, ['DO THE DOORS']);
    assert.match(board.words, /After: Doors, changed/);

    const { question, answered, typed, replied } = seen;
    assert.deepEqual(question.columns, { 'Needs you': ['Doors, changed'], Waiting: ['Roof'] });
    assert.match(question.words, /npm test/);
    assert.deepEqual(seen.tooSoon.answers, [], 'a press right after the question came does not count');
    assert.deepEqual(answered.answers, ['yes'], 'the board answers as the chat does');
    assert.ok(blocked.list.some((words) => words.includes('Stuck') && words.includes('in a team')), 'it needs the user, so it has a row');
    assert.deepEqual(typed.reply, { value: 'Make them blue', isFocused: true, at: 4 }, 'news takes nothing away from a user who types');
    assert.deepEqual(replied.sent, ['DO THE DOORS', 'Make them blue']);
    assert.deepEqual([seen.opened.focus, seen.opened.chat], ['message-input', 'w1'], 'the user can write at once');

    assert.deepEqual(blocked.columns, { 'Needs you': ['Doors, changed'], Waiting: ['Roof'] });
    assert.match(blocked.words, /The same lines changed/);
    assert.ok(['Open chat', 'Try again', 'Count as done'].every((each) => blocked.buttons.includes(each)));
    assert.ok(seen.clash.buttons.includes('Try again') && !seen.clash.buttons.includes('Count as done') && seen.clash.reply === null, 'only a new try mends two changes of the same lines');
    assert.deepEqual(done.columns, { Done: ['Doors, changed', 'Roof'] });
    assert.ok(done.buttons.includes('Bring back'));
    const { brought, tidied } = seen;
    assert.ok(!brought.buttons.includes('Bring back') && brought.buttons.includes('Tidy up...'));
    assert.match(brought.status, /in your project/);
    assert.deepEqual(tidied.removed, ['w0', 'w1']);
    assert.ok(!tidied.buttons.includes('Tidy up...'));
    assert.ok(seen.wide.across > 1, 'a wide panel has columns beside each other');
    for (const [name, { over = [] }] of Object.entries(seen)) assert.deepEqual(over, [], `${name} fits in the panel`);
    assert.equal(seen.caching.kind, 'no-cache', 'a page that loads again is never an old one');
    assert.deepEqual(seen.problems, []);
});
