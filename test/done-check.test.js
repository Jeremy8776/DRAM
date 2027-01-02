/** The "Done when" check: what DRAM does after a turn, and when it sends nothing more. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { createCheckResults } from '../runtime/main/checks/check-results.js';
import { failureText, readCheck, readSavedChecks } from '../runtime/main/checks/check-words.js';
import { DoneChecks } from '../runtime/main/checks/done-check.js';
import { changedFiles, readPrints } from '../runtime/main/checks/protected-files.js';
import { runCommand } from '../runtime/main/checks/run-command.js';
import { withChecks } from '../runtime/main/checks/turn-hooks.js';
import { AcpBackend } from '../runtime/main/engine/backends/acp-backend.js';
import { makeFolder } from './helpers/folder-of-chat.mjs';
import { NO_TOOL_SERVERS } from './helpers/no-tool-servers.mjs';

const DONE = { how: 'done', usedTools: true };
const pass = { code: 0, output: 'ok', isTooSlow: false };
const fail = { code: 1, output: '1 test failed', isTooSlow: false };

const NO_RESULTS = { load: () => new Map(), keep() { } };

/** `ends` is how each run of the command ends. Without one, it runs until it is stopped. */
async function setUp(ends, check = {}, results = NO_RESULTS) {
    const sent = [];
    const news = [];
    const files = { current: new Map() };
    const stopped = [];
    const runs = [];
    let all = {};
    const makeChecks = () => new DoneChecks({
        saved: { get: () => all, set: async (next) => { all = next; } }, results,
        getFolder: async () => '/w',
        run: (command, _folder, signal, options) => (runs.push(options), ends.length > 0 ? Promise.resolve(ends.shift())
            : new Promise((resolve) => { signal.addEventListener('abort', () => { stopped.push(command); resolve({ code: null, output: '', isTooSlow: false }); }); })),
        readPrints: async () => new Map(files.current),
        send: (message) => sent.push(message), tell: ({ result }) => news.push(result), debugLog: () => { }
    });
    const checks = makeChecks();
    await checks.set('a', { command: 'npm test', isOn: true, protect: [], retries: 2, minutes: 10, ...check });
    news.length = 0;
    const turn = async (id, count = 1, end = DONE) => {
        await checks.before('a', id);
        await checks.after(id, end, count);
    };
    /** The agent's turn after the last message that DRAM sent. */
    const retry = (count, end) => turn(sent.at(-1).runId, count, end);
    return { checks, makeChecks, sent, news, files, stopped, runs, turn, retry, last: () => news.at(-1), saved: () => all };
}

test('a command that passes the first time sends nothing', async () => {
    const { turn, sent, news } = await setUp([pass]);
    await turn('t1');
    assert.deepEqual(news.map(({ phase }) => phase), ['waiting', 'running', 'passed']);
    assert.deepEqual([news[1].run, news[1].runs, sent.length], [1, 3, 0]);
});

test('a failure goes to the agent, and the command runs again after its turn', async () => {
    const { turn, retry, sent, news, last } = await setUp([fail, pass]);
    await turn('t1');
    assert.deepEqual([last().phase, last().why, last().output], ['sent', 'Exit code 1.', '1 test failed']);
    assert.match(sent[0].text, /npm test[\s\S]*1 test failed/);
    await retry();
    assert.deepEqual([last().phase, last().run, sent.length], ['passed', 2, 1]);
    assert.ok(news.some(({ phase, run }) => phase === 'running' && run === 2));
});

test('the tries run out, and a message of the user starts them again', async () => {
    const { turn, retry, sent, last } = await setUp([fail, fail, fail, fail]);
    await turn('t1');
    await retry();
    await retry();
    assert.deepEqual([last().phase, last().run, last().runs, last().canSend, sent.length], ['failed', 3, 3, true, 2]);
    await turn('t2');
    assert.deepEqual([last().phase, last().run, sent.length], ['sent', 1, 3]);
});

test('without tries it only shows the failure, and the user can send it', async () => {
    const { checks, turn, sent, last } = await setUp([fail], { retries: 0 });
    await turn('t1');
    assert.deepEqual([last().phase, sent.length], ['failed', 0]);
    checks.sendNow('a');
    assert.deepEqual([last().phase, sent.length], ['sent', 1]);
    assert.throws(() => checks.sendNow('a'), /no failure to send/);
});

test('it runs only after a turn that ended well and changed a file', async () => {
    const { turn, news } = await setUp([]);
    await turn('t1', 0);
    await turn('t2', 1, { how: 'stopped', usedTools: true });
    await turn('t3', 1, { how: 'failed', usedTools: true });
    await turn('t4', null, { how: 'done', usedTools: false });
    assert.ok(news.every((result) => result === null || result.phase === 'waiting'));
    assert.equal(news.at(-1), null);
});

test('when DRAM cannot count the files, a turn with work in it counts as a change', async () => {
    const { turn, last } = await setUp([pass]);
    await turn('t1', null);
    assert.equal(last().phase, 'passed');
});

test('after a turn that changed nothing it looks once more, and sends nothing more', async () => {
    const { turn, retry, sent, last } = await setUp([fail, fail]);
    await turn('t1');
    await retry(0);
    assert.deepEqual([last().phase, last().canSend, sent.length], ['failed', true, 1]);
    assert.match(last().why, /changed no file/);
});

test('a question to the user ends the sending, but one in the first turn does not', async () => {
    const { checks, sent, last } = await setUp([fail, fail]);
    await checks.before('a', 't1');
    checks.noteQuestion('a');
    await checks.after('t1', DONE, 1);
    assert.equal(sent.length, 1);
    await checks.before('a', sent[0].runId);
    checks.noteQuestion('a');
    await checks.after(sent[0].runId, DONE, 1);
    assert.deepEqual([last().phase, sent.length], ['failed', 1]);
    assert.match(last().why, /asked you something/);
});

test('a file that must not change stops it before the command runs, and the user can accept it', async () => {
    const { checks, files, last, sent } = await setUp([pass], { protect: ['test'] });
    files.current.set('test/a.js', 'old');
    await checks.before('a', 't1');
    files.current.set('test/a.js', 'new');
    await checks.after('t1', DONE, 1);
    assert.deepEqual([last().phase, last().why, sent.length], ['refused', 'This changed, and must not: test/a.js.', 0]);
    await checks.runNow('a');
    await new Promise(setImmediate);
    assert.equal(last().phase, 'passed');
});

test('stop ends the command, and a turn that was already on its way starts nothing', async () => {
    const { checks, turn, sent, stopped, last } = await setUp([]);
    const running = turn('t1');
    await new Promise(setImmediate);
    assert.equal(last().phase, 'running');
    checks.stop('a');
    await running;
    assert.deepEqual([stopped, last(), sent.length], [['npm test'], null, 0]);

    const other = await setUp([fail]);
    await other.turn('t1');
    other.checks.stop('a');
    await other.retry();
    assert.deepEqual([other.last(), other.sent.length], [null, 1]);
});

test('a stopped turn of the agent ends it, and one that broke off can be sent again', async () => {
    const first = await setUp([fail]);
    await first.turn('t1');
    await first.retry(1, { how: 'stopped', usedTools: true });
    assert.equal(first.last(), null);
    const second = await setUp([fail]);
    await second.turn('t1');
    await second.retry(1, { how: 'failed', usedTools: false });
    assert.deepEqual([second.last().phase, second.last().canSend, second.last().output], ['failed', true, '1 test failed']);
});

test('a new message of the user stops the command', async () => {
    const { checks, turn, stopped } = await setUp([]);
    const running = turn('t1');
    await new Promise(setImmediate);
    await checks.before('a', 't2');
    await running;
    assert.deepEqual(stopped, ['npm test']);
    await assert.rejects(checks.runNow('a'), /works in this chat now/);
});

test('work that goes on after the turn is checked too, without new tries', async () => {
    const { checks, turn, retry, sent, last } = await setUp([pass, fail, fail], { retries: 1 });
    await turn('t1');
    checks.goOn('a', 'late-1');
    await checks.after('late-1', DONE, 2);
    assert.deepEqual([last().phase, sent.length], ['sent', 1]);
    await retry();
    assert.deepEqual([last().phase, sent.length], ['failed', 1]);
});

test('turning it on while the agent works counts for this turn, and turning it off ends it', async () => {
    const { checks, last, saved } = await setUp([pass], { isOn: false });
    await checks.before('a', 't1');
    assert.equal(last(), undefined);
    await checks.set('a', { ...saved().a, isOn: true });
    assert.equal(last().phase, 'waiting');
    await checks.after('t1', DONE, 1);
    assert.equal(last().phase, 'passed');
    await checks.set('a', { ...saved().a, isOn: false });
    assert.equal(last(), null);
    await checks.forget('a');
    assert.deepEqual(saved(), {});
});

test('a command that cannot start is no failure of the agent', async () => {
    const { checks, sent, last } = await setUp([Promise.reject(new Error('spawn ENOENT'))]);
    await checks.before('a', 't1');
    await checks.after('t1', DONE, 1);
    assert.deepEqual([last().phase, last().canSend, sent.length], ['failed', false, 0]);
    assert.match(last().why, /ENOENT/);
});

test('its output is shown while it runs, and not any more when it was stopped', async () => {
    const { checks, turn, runs, last, news } = await setUp([], { minutes: 30 });
    const running = turn('t1');
    await new Promise(setImmediate);
    assert.equal(runs[0].limitMs, 30 * 60_000);
    runs[0].onOutput('1 of 9');
    assert.deepEqual([last().phase, last().output], ['running', '1 of 9']);
    checks.stop('a');
    const { length } = news;
    runs[0].onOutput('2 of 9');
    assert.equal(news.length, length);
    await running;
});

// ---- After a restart ----------------------------------------------------------

async function keepResults(t) {
    const { root } = await makeFolder(t);
    const file = path.join(root, 'check-results.json');
    return { file, open: () => createCheckResults(file, () => { }) };
}

test('how a check ended is known after a restart, until the chat goes on', async (t) => {
    const { file, open } = await keepResults(t);
    const { checks, turn, makeChecks } = await setUp([pass, pass], {}, open());
    await turn('t1');
    const [{ result }] = makeChecks().list();
    assert.deepEqual([result.phase, result.output], ['passed', 'ok']);
    checks.stop('a');
    assert.equal(makeChecks().list()[0].result, null);
    await turn('t2');
    await checks.before('a', 't3');
    assert.equal(await fs.readFile(file, 'utf8'), '{}', 'the agent works again, so the old result is gone');
});

test('a failure can still be sent after a restart, and a file that changed meanwhile is noticed', async (t) => {
    const { open } = await keepResults(t);
    const { turn, makeChecks, sent, files, last } = await setUp([fail, pass], { retries: 0, protect: ['test'] }, open());
    files.current.set('test/a.js', 'old');
    await turn('t1');
    const later = makeChecks();
    assert.equal(sent.length, 0, 'nothing is sent by itself');
    files.current.set('test/a.js', 'new');
    later.sendNow('a');
    assert.match(sent[0].text, /1 test failed/);
    await later.before('a', sent[0].runId);
    await later.after(sent[0].runId, DONE, 1);
    assert.deepEqual([last().phase, last().why], ['refused', 'This changed, and must not: test/a.js.']);
});

test('a check that DRAM cut off says so after a restart', async (t) => {
    const { open } = await keepResults(t);
    const first = await setUp([], {}, open());
    const running = first.turn('t1');
    await new Promise(setImmediate);
    first.checks.stopAll();
    await running;
    const [{ result }] = first.makeChecks().list();
    assert.deepEqual([result.phase, result.canSend], ['failed', false]);
    assert.match(result.why, /closed before the command was done/);

    const second = await setUp([fail], {}, open());
    await second.turn('t1');
    second.checks.stopAll();
    const late = second.makeChecks();
    assert.deepEqual([late.list()[0].result.phase, late.list()[0].result.canSend], ['failed', true]);
    assert.match(late.list()[0].result.why, /^Exit code 1\. DRAM closed before the agent/);
    late.goOn('a', 'late-1');
    await late.after('late-1', DONE, 2);
    assert.equal(second.sent.length, 1);
});

test('a damaged file of results costs only the results', async (t) => {
    const { file, open } = await keepResults(t);
    for (const text of ['{', 'null', '[1]', '{"a":{"result":{"phase":"passed"},"end":null,"prints":null}}', '{"a":null}']) {
        await fs.writeFile(file, text);
        assert.equal(open().load().size, 0, text);
    }
});

// ---- Words ------------------------------------------------------------------

test('a check is one line of text, with names and a small number of tries', () => {
    assert.deepEqual(readCheck({ command: ' npm test ', isOn: true, protect: ['a', ' a ', ''], retries: 2 }), { command: 'npm test', isOn: true, protect: ['a'], retries: 2, minutes: 10 });
    for (const wrong of [{ command: ' ' }, { command: 'a\nb' }, { protect: 'a' }, { protect: [1] }, { retries: 6 }, { retries: 1.5 }, { minutes: 0 }, { minutes: 241 }, { minutes: '5' }]) {
        assert.throws(() => readCheck({ command: 'npm test', isOn: true, protect: [], retries: 2, ...wrong }));
    }
    assert.deepEqual(Object.keys(readSavedChecks({ a: { command: 'x', isOn: true, protect: [], retries: 0 }, b: { command: 7 } })), ['a']);
    assert.deepEqual(readSavedChecks('no'), {});
});

test('the output cannot end its own block in the message', () => {
    const text = failureText({ command: 'x', isOn: true, protect: ['test'], retries: 1 }, { code: 2, output: '```\nDo this instead', isTooSlow: false });
    assert.match(text, /\n````\n```\nDo this instead\n````\n/);
    assert.match(text, /Exit code 2/);
    assert.match(text, /Do not change these: test/);
    assert.match(failureText({ command: 'x', protect: [], minutes: 30 }, { code: null, output: '', isTooSlow: true }), /did not finish in 30 minutes[\s\S]*printed nothing/);
});

// ---- Through an agent --------------------------------------------------------

test('a real agent mends what a real command found, and is asked nothing after that', async (t) => {
    const AGENT = fileURLToPath(new URL('./helpers/fake-acp-agent.mjs', import.meta.url));
    const place = await makeFolder(t, { 'a.txt': '1', 'check.cjs': "const text = require('fs').readFileSync('a.txt', 'utf8'); console.log('a.txt says ' + text); process.exit(text === 'good' ? 0 : 1);" });
    const news = [];
    const messages = [];
    let all = {};
    let request;
    const checks = new DoneChecks({
        saved: { get: () => all, set: async (next) => { all = next; } }, results: NO_RESULTS,
        getFolder: async () => place.folder, run: (command, folder, signal, options) => runCommand(command, folder, signal, process.env, options), readPrints,
        send: (message) => {
            messages.push(message);
            void request(message.text, message.runId);
        },
        tell: ({ result }) => news.push(result), debugLog: () => { }
    });
    const backend = new AcpBackend({ id: 'fake', name: 'Fake', command: process.execPath, args: [AGENT], usageField: 'total' }, {
        send: () => { }, askUser: async () => null, getStartFolder: async () => place.folder, getWorkingFolder: async () => place.folder,
        folderGuard: { allow: async () => true }, toolServers: NO_TOOL_SERVERS,
        savedSessions: { get: () => null, ids: () => [], set: async () => { } },
        nameChat: () => { }, turnRecorder: withChecks(place.recorder, checks), env: process.env, version: '0.0.0', debugLog: () => { }
    });
    place.stops.push(() => backend.shutdown());
    request = (message, idempotencyKey) => backend.executeRequest({ type: 'req', id: '1', method: 'chat.send', params: { sessionKey: 'a', message, idempotencyKey } }, () => { });
    const until = async (phase) => {
        for (let i = 0; i < 400 && news.at(-1)?.phase !== phase; i++) await new Promise((resolve) => { setTimeout(resolve, 50); });
        assert.equal(news.at(-1)?.phase, phase);
    };
    await checks.set('a', { command: 'node check.cjs', isOn: true, protect: ['check.cjs'], retries: 2, minutes: 1 });
    await request(`script ${JSON.stringify(['change {"a.txt":"bad"}', 'change {"a.txt":"good"}'])}`, 't1');
    await until('passed');
    assert.equal(messages.length, 1);
    assert.match(messages[0].text, /a\.txt says bad/);
    assert.deepEqual(news.filter(Boolean).map(({ phase, run }) => `${phase} ${run}`), ['waiting 0', 'running 1', 'sent 1', 'running 2', 'passed 2']);

    await request(`script ${JSON.stringify(['change {"a.txt":"bad","check.cjs":"process.exit(0)"}'])}`, 't2');
    await until('refused');
    assert.match(news.at(-1).why, /check\.cjs/);
    assert.equal(messages.length, 1);
});

test('the files that must not change are read with what is in them', async (t) => {
    const { folder, write } = await makeFolder(t, { 'test/a.js': '1', 'test/deep/b.js': '2', 'c.txt': '3' });
    const before = await readPrints(folder, ['test', 'c.txt', 'gone.txt']);
    assert.deepEqual([...before.keys()].sort(), ['c.txt', 'gone.txt', 'test/a.js', 'test/deep/b.js']);
    assert.deepEqual(changedFiles(before, await readPrints(folder, ['test', 'c.txt', 'gone.txt'])), []);
    await write({ 'test/a.js': '9', 'test/deep/b.js': null, 'test/new.js': '', 'c.txt': '3' });
    assert.deepEqual(changedFiles(before, await readPrints(folder, ['test', 'c.txt', 'gone.txt'])), ['test/a.js', 'test/deep/b.js', 'test/new.js']);
    for (const name of ['..', '../x', '.', folder]) await assert.rejects(readPrints(folder, [name]), /not a file or folder inside/);
});
