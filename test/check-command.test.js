/** Running the user's own command line, with real programs. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { endOfOutput, runCommand } from '../runtime/main/checks/run-command.js';
import { makeFolder } from './helpers/folder-of-chat.mjs';

const never = new AbortController().signal;
const run = (command, folder, { signal = never, limit = 60_000, onOutput } = {}) => runCommand(command, folder, signal, process.env, { limitMs: limit, onOutput });
const isAlive = (pid) => {
    try {
        process.kill(pid, 0);
        return true;
    } catch {
        return false;
    }
};
const gone = async (pid) => {
    for (let i = 0; i < 100 && isAlive(pid); i++) await new Promise((resolve) => { setTimeout(resolve, 50); });
    return !isAlive(pid);
};
/** Starts a child that would run for ever, and writes its id. */
const HANG = "const c = require('child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit' }); require('fs').writeFileSync('pid.txt', String(c.pid)); console.log('started'); setInterval(() => {}, 1000);";
const readPid = async (folder) => {
    for (let i = 0; i < 200; i++) {
        const text = await fs.readFile(path.join(folder, 'pid.txt'), 'utf8').catch(() => '');
        if (text) return Number(text);
        await new Promise((resolve) => { setTimeout(resolve, 50); });
    }
    throw new Error('It did not start.');
};

test('it runs in the folder, and gives the code and both outputs', async (t) => {
    const { folder } = await makeFolder(t, { 'ok.cjs': "console.log('in ' + require('path').basename(process.cwd()));", 'no.cjs': "console.log('out'); console.error('err'); process.exit(3);" });
    assert.deepEqual(await run('node ok.cjs', folder), { code: 0, output: 'in work', isTooSlow: false });
    const { code, output } = await run('node no.cjs', folder);
    assert.equal(code, 3);
    assert.deepEqual(output.split('\n').sort(), ['err', 'out']);
});

test('the line is the same as in a terminal, with quotes and more than one command', async (t) => {
    const { folder } = await makeFolder(t, { 'a b.cjs': 'console.log(process.argv[2]);' });
    assert.equal((await run('node "a b.cjs" "one & two" && node "a b.cjs" three', folder)).output, 'one & two\nthree');
});

test('a program that waits for an answer gets none, so it does not hang', async (t) => {
    const { folder } = await makeFolder(t, { 'ask.cjs': "process.stdin.on('data', () => {}).on('end', () => { console.log('no answer'); process.exit(4); });" });
    assert.deepEqual(await run('node ask.cjs', folder), { code: 4, output: 'no answer', isTooSlow: false });
});

test('one that hangs is stopped at the limit, with what it started', async (t) => {
    const { folder } = await makeFolder(t, { 'hang.cjs': HANG });
    const end = await run('node hang.cjs', folder, { limit: 2500 });
    assert.deepEqual([end.code, end.isTooSlow], [null, true]);
    assert.equal(await gone(await readPid(folder)), true);
});

test('its output comes in parts while it runs, and nothing comes after the end', async (t) => {
    const { folder } = await makeFolder(t, { 'slow.cjs': "console.log('one'); const wait = setInterval(() => { if (!require('fs').existsSync('go.txt')) return; clearInterval(wait); console.log('two'); }, 20);" });
    const parts = [];
    const { output } = await run('node slow.cjs', folder, { onOutput: (text) => { parts.push(text); void fs.writeFile(path.join(folder, 'go.txt'), ''); } });
    assert.equal(output, 'one\ntwo');
    assert.equal(parts[0], 'one');
    const { length } = parts;
    await new Promise((resolve) => { setTimeout(resolve, 700); });
    assert.equal(parts.length, length);
});

test('a stop ends it at once, with what it started', async (t) => {
    const { folder } = await makeFolder(t, { 'hang.cjs': HANG });
    const stop = new AbortController();
    const running = run('node hang.cjs', folder, { signal: stop.signal });
    const pid = await readPid(folder);
    stop.abort();
    assert.equal((await running).code, null);
    assert.equal(await gone(pid), true);
    assert.equal((await run('node hang.cjs', folder, { signal: stop.signal })).code, null);
});

test('a program that is left running does not hold the end back', async (t) => {
    const { folder } = await makeFolder(t, { 'leave.cjs': "const c = require('child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit', detached: true }); c.unref(); require('fs').writeFileSync('pid.txt', String(c.pid)); process.exit(0);" });
    const { code } = await run('node leave.cjs', folder);
    process.kill(await readPid(folder));
    assert.equal(code, 0);
});

test('a folder that is gone is an error, not a failed check', async (t) => {
    const { folder } = await makeFolder(t);
    await assert.rejects(run('node -v', path.join(folder, 'gone')));
});

test('only the end is kept, without colours and progress bars', () => {
    assert.equal(endOfOutput('\u001b[31mred\u001b[0m\r\n10%\r50%\r100%\r\nend  \n\n'), 'red\n100%\nend');
    assert.equal(endOfOutput('first line\nsecond\nthird', 14), 'second\nthird');
    assert.equal(endOfOutput('x'.repeat(50), 10), 'x'.repeat(10));
});
