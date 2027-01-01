/** The worker with a small Node program in place of Python, and the Python script's own rules when Python is here. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { SpeechWorker, pythonOfWhisper } from '../runtime/main/speech-worker.js';

/** Answers with its process id and the sound. The words `crash` and `hang` do that, the model `bad` cannot load. */
const PROGRAM = `
require('readline').createInterface({ input: process.stdin }).on('line', (line) => {
    const { id, model, wav, draft } = JSON.parse(line);
    const sound = Buffer.from(wav || '', 'base64').toString();
    if (sound === 'crash' || (sound === 'crash once' && !require('fs').existsSync(process.argv[1]))) {
        if (sound === 'crash once') require('fs').writeFileSync(process.argv[1], '');
        process.stderr.write('out of memory\\n', () => process.exit(1));
        return;
    }
    if (sound === 'hang') return;
    console.log('a stray line');
    console.log(JSON.stringify(model === 'bad' ? { id, error: 'no such model' } : { id, text: [process.pid, model, sound, draft ? 'draft' : ''].join(' ').trim() }));
}).on('close', () => process.exit());`;
const good = [process.execPath, ['-e', PROGRAM]];

function make(t, options = {}) {
    const worker = new SpeechWorker({ commands: () => [good], ...options });
    t.after(() => worker.stop());
    return worker;
}
const say = async (worker, sound, options, model = 'base') => {
    const [pid, ...rest] = (await worker.words(Buffer.from(sound), model, options)).split(' ');
    return { pid, text: rest.join(' ') };
};
const isRunning = (pid) => { try { process.kill(Number(pid), 0); return true; } catch { return false; } };
const until = async (check) => { for (let i = 0; i < 100 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 20)); return check(); };

test('one process loads the model and answers every sentence', async (t) => {
    const worker = make(t);
    await worker.warm('base');
    const [one, two] = await Promise.all([say(worker, 'hello'), say(worker, 'there', { draft: true })]);
    assert.deepEqual([one.text, two.text], ['base hello', 'base there draft']);
    assert.equal(one.pid, two.pid);
    assert.deepEqual(await say(worker, 'big', {}, 'large'), { pid: one.pid, text: 'large big' });
});

test('a crash in a sentence starts the worker again, one time', async (t) => {
    const mark = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dram-speech-')), 'crashed');
    t.after(() => fs.rmSync(path.dirname(mark), { recursive: true }));
    const worker = make(t, { commands: () => [[process.execPath, ['-e', PROGRAM, mark]]] });
    const before = await say(worker, 'hello');
    const after = await say(worker, 'crash once');
    assert.equal(after.text, 'base crash once');
    assert.notEqual(after.pid, before.pid);
    await assert.rejects(say(worker, 'crash'), /out of memory/);
    assert.equal((await say(worker, 'hello')).text, 'base hello');
});

test('a worker that does not answer is stopped, and the next sentence gets a new one', async (t) => {
    const worker = make(t);
    const { pid } = await say(worker, 'hello');
    await assert.rejects(say(worker, 'hang', { timeoutMs: 100 }), /did not answer/);
    assert.notEqual((await say(worker, 'hello')).pid, pid);
});

test('the next Python is tried, and a failure is not repeated until voice mode opens again', async (t) => {
    let tries = 0;
    const missing = ['dram-no-such-python', []];
    const worker = make(t, { commands: () => { tries++; return [missing, good]; } });
    assert.equal((await say(worker, 'hello')).text, 'base hello');
    const none = make(t, { commands: () => { tries++; return [missing]; } });
    tries = 0;
    await assert.rejects(none.warm('base'), /ENOENT/);
    await assert.rejects(say(none, 'hello'), /ENOENT/);
    assert.equal(tries, 1);
    await assert.rejects(none.warm('base'));
    assert.equal(tries, 2);
    await assert.rejects(make(t).warm('bad'), /no such model/);
});

test('it stops after some time without work, and when DRAM quits', async (t) => {
    const worker = make(t, { idleMs: 60 });
    const { pid } = await say(worker, 'hello');
    assert.ok(await until(() => !isRunning(pid)), 'idle');
    const next = await say(worker, 'hello');
    assert.notEqual(next.pid, pid);
    worker.stop();
    assert.ok(await until(() => !isRunning(next.pid)), 'stopped');
    const loading = make(t);
    const warming = loading.warm('base');
    loading.stop();
    await assert.rejects(warming, /was stopped/);
});

test('the Python of the installed program is the one named inside it', (t) => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'dram-speech-'));
    t.after(() => fs.rmSync(folder, { recursive: true }));
    const python = path.join(folder, 'python3.exe');
    fs.writeFileSync(python, '');
    fs.writeFileSync(path.join(folder, 'whisper.exe'), `MZ\0\0#!${python}\r\nPK`);
    assert.equal(pythonOfWhisper([path.join(folder, 'none'), folder]), python);
    fs.writeFileSync(path.join(folder, 'whisper.exe'), '#!/usr/bin/env python3\n');
    assert.equal(pythonOfWhisper([folder]), null);
});
