/** A team at work: real git and real separate copies. The test plays the agents. */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';

import { ChatIndex } from '../runtime/main/chats/chat-index.js';
import { createTeamFile } from '../runtime/main/teams/team-file.js';
import { Teams } from '../runtime/main/teams/teams.js';
import { Worktrees } from '../runtime/main/worktrees/worktrees.js';
import { makeFolder } from './helpers/folder-of-chat.mjs';

const run = promisify(execFile);
const CHECK = { command: 'npm test', isOn: true, protect: [], retries: 2 };
const engine = (id, extra = {}) => ({ id, name: id.toUpperCase(), isConnected: () => true, getCapabilities: () => ({ usesFolder: true }), ...extra });

async function setUp(t) {
    const place = await makeFolder(t, { 'a.txt': '1\n', 'sub/b.txt': 'b\n' });
    const { root, folder, write, read } = place;
    for (const args of [['init', '-q'], ['add', '-A'], ['commit', '-qm', 'one']]) await run('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: folder });
    const index = new ChatIndex(path.join(root, 'index.json'));
    const worktrees = new Worktrees({ place: path.join(root, 'data', 'worktrees'), root: path.join(root, 'copies'), data: path.join(root, 'data'), home: path.join(root, 'home'), env: process.env, index, debugLog() { } });
    const engines = { lead: engine('lead'), one: engine('one'), two: engine('two'), words: { id: 'words', name: 'WORDS', isConnected: () => true }, broken: engine('broken', { isConnected: () => false, getNotReadyReason: () => 'BROKEN is not signed in.' }) };
    const checks = { known: {}, results: {}, list() { return Object.entries(this.known).map(([chatId, check]) => ({ chatId, check, result: this.results[chatId] ? { phase: this.results[chatId] } : null })); }, async set(chatId, check) { this.known[chatId] = check; } };
    const sent = [];
    const file = createTeamFile(path.join(root, 'teams.json'), () => { });
    const open = () => new Teams({
        index, worktrees, checks, file, registry: { getEngine: (id) => engines[id], hasEngine: (id) => id in engines, startEngine: async () => { } },
        getDefaultFolder: async () => folder, send: (message) => sent.push(message), tell() { }, debugLog: (...args) => { throw new Error(args.join(' ')); }
    });
    const teams = open();
    const hooks = teams.watch(worktrees.watch({ before: async () => { }, after: async () => { }, goOn() { } }));
    index.add({ id: 'start', title: 'New chat' });
    const until = async (isDone) => { for (let i = 0; i < 400 && !isDone(); i++) await sleep(25); assert.ok(isDone()); };
    let turns = 0;
    /** Begins a turn in a chat. The result ends it with these changes and these words. */
    const begin = async (chatId) => {
        const turnId = `turn-${++turns}`;
        await hooks.before(chatId, turnId, () => false);
        return async (files, text, how = 'done') => {
            await write(files, index.get(chatId).folder);
            teams.hear({ event: 'chat', payload: { state: 'final', sessionKey: chatId, message: { content: [{ text }] }, usage: { inputTokens: 10, outputTokens: 5 } } });
            await hooks.after(turnId, { how, usedTools: true });
        };
    };
    const act = async (chatId, files, text, how) => (await begin(chatId))(files, text, how);
    const start = (more = {}) => teams.start({ chatId: 'start', folder: null, goal: 'Make it', leadId: 'lead', workers: ['one', 'two'], limit: 2, hasReview: false, isPlanned: false, ...more });
    const team = (id) => teams.list().find((each) => each.id === id);
    const task = (id, taskId) => team(id).tasks.find((each) => each.id === taskId);
    const isAt = (id, taskId, state) => () => task(id, taskId).state === state && (state !== 'working' || sent.some(({ chatId }) => chatId === task(id, taskId).chatId));
    const inTeam = (id, name) => fs.readFile(path.join(index.get(id).folder, name), 'utf8').catch((err) => err.code);
    return { ...place, read, index, teams, checks, sent, open, hooks, until, begin, act, start, team, task, isAt, inTeam };
}

const plan = (id, after = [], more = {}) => ({ id, title: `Task ${id}`, details: '', engineId: 'one', after, ...more });

test('a planned team: the lead plans, the user approves, and the work comes together outside the project', async (t) => {
    const { teams, index, sent, until, act, start, team, task, isAt, inTeam, read } = await setUp(t);
    const { id, problem } = await start({ isPlanned: true, hasReview: true });
    assert.equal(problem, null);
    assert.equal(team(id).phase, 'planning');
    assert.match(sent[0].text, /> Make it/);
    assert.equal(sent[0].asked, 'Make it');
    await act(id, {}, `A plan:\n\`\`\`\`team\n${JSON.stringify([{ id: 'a', title: 'First', agent: 'ONE' }, { id: 'b', title: 'Second', agent: 'TWO', after: ['a'] }])}\n\`\`\`\``);
    assert.equal(team(id).phase, 'draft');
    assert.equal(sent.length, 1, 'nothing starts before the user says so');

    await teams.run(id, team(id).tasks);
    await until(isAt(id, 'a', 'working'));
    assert.equal(task(id, 'b').state, 'waiting');
    assert.notEqual(index.get(task(id, 'a').chatId).folder, index.get(id).folder);
    await act(task(id, 'a').chatId, { 'a.txt': '2\n' }, 'TEAM: done - changed a');
    await until(isAt(id, 'b', 'working'));
    assert.equal(await inTeam(id, 'a.txt'), '2\n');
    assert.match(sent.at(-1).text, /First: changed a/);
    assert.equal(await fs.readFile(path.join(index.get(task(id, 'b').chatId).folder, 'a.txt'), 'utf8'), '2\n', 'the next task starts from the work before it');
    await act(task(id, 'b').chatId, { 'new.txt': 'n\n' }, 'TEAM: done - added new');

    await until(() => team(id).phase === 'reviewing');
    await until(() => sent.at(-1).chatId === id);
    assert.match(sent.at(-1).text, /- Second: added new/);
    await act(id, {}, 'All good.');
    assert.equal(team(id).phase, 'done');
    assert.equal(await inTeam(id, 'new.txt'), 'n\n');
    assert.equal(await read('a.txt'), '1\n', 'the project is as it was');
    assert.deepEqual([task(id, 'a').files, task(id, 'a').tokens], [1, 15]);

    assert.equal(team(id).isBrought, false);
    teams.noteBrought(index.get(task(id, 'a').chatId).worktree.id);
    assert.equal(team(id).isBrought, false, 'the copy of a task is not the work of the team');
    teams.noteBrought(index.get(id).worktree.id);
    assert.equal(team(id).isBrought, true);
    await act(id, { 'a.txt': '3\n' }, 'One more thing.');
    assert.deepEqual([team(id).phase, team(id).isBrought], ['done', false], 'there is something new to bring');
});

test('no more agents than the limit work at once, and the lead at work holds everything back', async (t) => {
    const { teams, until, begin, act, start, team, task, isAt, inTeam } = await setUp(t);
    const { id } = await start();
    await teams.run(id, ['a', 'b', 'c'].map((each) => plan(each)));
    await until(() => isAt(id, 'a', 'working')() && isAt(id, 'b', 'working')());
    assert.equal(task(id, 'c').state, 'waiting');
    const endLead = await begin(id);
    await act(task(id, 'a').chatId, { 'x.txt': 'x' }, 'TEAM: done - x');
    await sleep(100);
    assert.deepEqual([task(id, 'a').state, task(id, 'c').state, await inTeam(id, 'x.txt')], ['joining', 'waiting', 'ENOENT']);
    await endLead({}, 'Only a question.');
    await until(isAt(id, 'c', 'working'));
    assert.equal(await inTeam(id, 'x.txt'), 'x');
    await act(task(id, 'b').chatId, {}, 'TEAM: done - nothing to change');
    await act(task(id, 'c').chatId, {}, 'TEAM: done');
    await until(() => team(id).phase === 'done');
});

test('two tasks that change one file: the second one waits for the user, and can try again from the newest work', async (t) => {
    const { teams, until, act, start, team, task, isAt, inTeam } = await setUp(t);
    const { id } = await start();
    await teams.run(id, [plan('a'), plan('b')]);
    await until(() => isAt(id, 'a', 'working')() && isAt(id, 'b', 'working')());
    const old = task(id, 'b').chatId;
    await act(task(id, 'a').chatId, { 'a.txt': 'from a\n' }, 'TEAM: done - a');
    await until(isAt(id, 'a', 'done'));
    await act(old, { 'a.txt': 'from b\n', 'b2.txt': 'b' }, 'TEAM: done - b');
    await until(isAt(id, 'b', 'stuck'));
    assert.match(task(id, 'b').why, /same file: a\.txt/);
    assert.equal(task(id, 'b').isClash, true);
    assert.deepEqual([await inTeam(id, 'a.txt'), await inTeam(id, 'b2.txt')], ['from a\n', 'ENOENT'], 'all of it or nothing');
    teams.tryAgain(id, 'b', 'two');
    await until(isAt(id, 'b', 'working'));
    assert.deepEqual(task(id, 'b').tries, [old], 'the earlier try can still be read');
    teams.forgetChat(old);
    assert.deepEqual([task(id, 'b').tries, task(id, 'b').state, task(id, 'b').isClash], [[], 'working', false]);
    assert.notEqual(task(id, 'b').chatId, old);
    assert.equal(task(id, 'b').engineId, 'two');
    await act(task(id, 'b').chatId, { 'a.txt': 'from a and b\n' }, 'TEAM: done - b');
    await until(() => team(id).phase === 'done');
    assert.equal(await inTeam(id, 'a.txt'), 'from a and b\n');
});

test('an agent that is stuck, silent, stopped or failed waits for the user, and the others go on', async (t) => {
    const { teams, until, act, start, team, task, isAt, sent } = await setUp(t);
    const { id } = await start({ limit: 4 });
    await teams.run(id, [plan('a'), plan('b'), plan('c'), plan('d'), plan('e', ['a'])]);
    await until(() => ['a', 'b', 'c', 'd'].every((each) => isAt(id, each, 'working')()));
    await act(task(id, 'a').chatId, {}, 'TEAM: stuck - which colour?');
    await act(task(id, 'b').chatId, {}, 'I looked at it.');
    await act(task(id, 'c').chatId, { 'c.txt': 'half' }, '', 'stopped');
    await act(task(id, 'd').chatId, {}, '', 'failed');
    await until(() => ['a', 'b', 'c', 'd'].every((each) => isAt(id, each, 'stuck')()));
    assert.deepEqual([task(id, 'a').why, task(id, 'a').isClash], ['which colour?', false]);
    assert.match(task(id, 'b').why, /changed no file/);
    assert.equal(task(id, 'e').state, 'waiting');

    await act(task(id, 'a').chatId, { 'colour.txt': 'blue' }, 'TEAM: done - blue', 'done');
    await until(isAt(id, 'e', 'working'));
    for (const each of ['b', 'c', 'd']) teams.accept(id, each);
    await until(() => ['b', 'c', 'd'].every((each) => isAt(id, each, 'done')()));
    assert.equal(task(id, 'c').files, 1);
    await act(task(id, 'e').chatId, {}, 'TEAM: done - e');
    await until(() => team(id).phase === 'done');
    assert.equal(sent.length, 5);
    assert.throws(() => teams.accept(id, 'a'), /does not wait/);
});

test('a task with a check is done only when the check passes', async (t) => {
    const { teams, checks, until, act, start, task, isAt } = await setUp(t);
    checks.known.start = CHECK;
    const { id } = await start();
    await teams.run(id, [plan('a')]);
    await until(isAt(id, 'a', 'working'));
    const { chatId } = task(id, 'a');
    assert.deepEqual(checks.known[chatId], CHECK);
    checks.results[chatId] = 'waiting';
    await act(chatId, { 'a.txt': '2' }, 'TEAM: done - a');
    assert.equal(task(id, 'a').state, 'working');
    teams.noteCheck(chatId, 'failed', 'It ended with code 1.');
    assert.match(task(id, 'a').why, /check did not pass\. It ended with code 1/);
    teams.noteCheck(chatId, 'passed');
    await until(isAt(id, 'a', 'done'));
});

test('a pause starts nothing new, and a restart waits for the user', async (t) => {
    const { teams, until, act, start, team, task, isAt, open, root } = await setUp(t);
    const { id } = await start({ limit: 1 });
    await teams.run(id, [plan('a'), plan('b')]);
    await until(isAt(id, 'a', 'working'));
    teams.pause(id);
    await act(task(id, 'a').chatId, { 'a.txt': '2' }, 'TEAM: done - a');
    await until(isAt(id, 'a', 'done'));
    await sleep(100);
    assert.equal(task(id, 'b').state, 'waiting');
    teams.goOn(id);
    await until(isAt(id, 'b', 'working'));
    const [again] = open().list();
    assert.deepEqual([again.phase, again.tasks[0].state, again.tasks[1].state], ['paused', 'done', 'stuck']);
    assert.match(again.tasks[1].why, /DRAM closed/);
    const older = JSON.parse(await fs.readFile(path.join(root, 'teams.json'), 'utf8')).map(({ isBrought, tasks, ...rest }) => ({ ...rest, tasks: tasks.map(({ tries, ...each }) => each) }));
    await fs.writeFile(path.join(root, 'teams.json'), JSON.stringify(older));
    const [known] = open().list();
    assert.deepEqual([known.isBrought, known.tasks.map(({ tries }) => tries)], [false, [[], []]], 'a team of an older DRAM');
    teams.forgetChat(id);
    assert.equal(team(id), undefined);
    assert.deepEqual(open().list(), []);
});

test('what cannot be a team says why, and a worker that does not start is stuck', async (t) => {
    const { teams, until, start, task, isAt, index, root } = await setUp(t);
    await assert.rejects(start({ goal: '  ' }), /Say what/);
    await assert.rejects(start({ workers: [] }), /at least one/);
    await assert.rejects(start({ workers: ['words'] }), /WORDS a folder/);
    await assert.rejects(start({ leadId: 'broken' }), /not signed in/);
    assert.equal(index.list().length, 1);
    assert.deepEqual(await fs.readdir(path.join(root, 'copies')).catch(() => []), []);
    const { id } = await start({ workers: ['broken', 'one'] });
    await assert.rejects(teams.run(id, [plan('a', ['a'])]), /never start/);
    await teams.run(id, [plan('a', [], { engineId: 'broken' })]);
    await until(isAt(id, 'a', 'stuck'));
    assert.match(task(id, 'a').why, /BROKEN is not signed in/);
});
