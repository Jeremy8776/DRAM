/** Starting npm-style `.cmd` programs on Windows: real cmd.exe and real processes, no network. */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { NO_TOOL_SERVERS } from './helpers/no-tool-servers.mjs';
import { AcpBackend } from '../runtime/main/engine/backends/acp-backend.js';
import { findProgram, startProgram, stopProgram } from '../runtime/main/engine/backends/acp-process.js';

const AGENT = fileURLToPath(new URL('./helpers/fake-acp-agent.mjs', import.meta.url));
const windowsOnly = { skip: process.platform !== 'win32' && 'batch files only exist on Windows', timeout: 30_000 };
const isAlive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** The batch file npm writes for a command line tool, which starts a bare `node`. */
const npmShim = (script) => `@ECHO off\r
GOTO start\r
:find_dp0\r
SET dp0=%~dp0\r
EXIT /b\r
:start\r
SETLOCAL\r
CALL :find_dp0\r
\r
IF EXIST "%dp0%\\node.exe" (\r
  SET "_prog=%dp0%\\node.exe"\r
) ELSE (\r
  SET "_prog=node"\r
  SET PATHEXT=%PATHEXT:;.JS;=;%\r
)\r
\r
endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "${script}" %*\r
`;

/** A folder of programs on the PATH, and a working folder with a planted `node` that must never run. */
async function setup(t) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dram (test) '));
    const bin = path.join(root, 'bin');
    const work = path.join(root, 'work');
    await Promise.all([fs.mkdir(bin), fs.mkdir(work)]);
    const print = path.join(root, 'print.mjs');
    await fs.writeFile(print, 'console.log(JSON.stringify(process.argv.slice(2)));');
    await fs.writeFile(path.join(bin, 'print.cmd'), npmShim(print));
    await fs.writeFile(path.join(bin, 'agent.cmd'), npmShim(AGENT));
    await fs.writeFile(path.join(work, 'node.cmd'), '@echo PLANTED\r\n');
    const env = { ...process.env };
    // Some terminals already set the second one, which would hide that DRAM has to.
    const unwanted = ['PATH', 'NODEFAULTCURRENTDIRECTORYINEXEPATH'];
    for (const key of Object.keys(env)) if (unwanted.includes(key.toUpperCase())) delete env[key];
    env.Path = [bin, path.dirname(process.execPath)].join(path.delimiter);
    // Windows cannot remove the working folder of a running program, so those stop first.
    const running = [];
    t.after(async () => {
        await Promise.all(running.map((backend) => backend.shutdown()));
        await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    });
    return { bin, work, env, running };
}

async function run(file, args, cwd, env) {
    const child = startProgram(file, args, cwd, env);
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    await once(child, 'close');
    return output.trim();
}

function startAgent({ work, env, running }, options = {}) {
    const waiting = new Map();
    const backend = new AcpBackend({ id: 'fake', name: 'Fake', command: 'agent', args: ['acp'] }, {
        send: (_channel, data) => {
            const payload = data.event === 'chat' ? data.payload : null;
            if (payload && payload.state !== 'delta') waiting.get(payload.runId)?.(payload);
        },
        askUser: async () => false,
        getStartFolder: async () => os.tmpdir(),
        getWorkingFolder: async () => work,
        folderGuard: { allow: async () => true },
        toolServers: NO_TOOL_SERVERS,
        savedSessions: { get: () => null, set: async () => { } },
        env: { ...env, FAKE_ACP: JSON.stringify(options) },
        version: '0.0.0',
        debugLog: () => { }
    });
    running.push(backend);
    const chat = async (message) => {
        const done = new Promise((resolve) => { waiting.set(message, resolve); });
        await backend.executeRequest({ method: 'chat.send', params: { sessionKey: 'main', message, idempotencyKey: message } }, () => { });
        const payload = await done;
        return payload.errorMessage ?? payload.message.content[0].text;
    };
    return { backend, chat };
}

test('a .cmd program is found on the PATH, and a real program wins in the same folder', windowsOnly, async (t) => {
    const { bin, work, env } = await setup(t);
    assert.equal(await findProgram('print', env), path.join(bin, 'print.cmd'));
    assert.equal(await findProgram('print.cmd', env), path.join(bin, 'print.cmd'));
    await fs.writeFile(path.join(bin, 'print.exe'), '');
    assert.equal(await findProgram('print', env), path.join(bin, 'print.exe'));
    // npm also writes a shell script without an extension, which Windows cannot run.
    await fs.writeFile(path.join(bin, 'script'), '#!/bin/sh\n');
    assert.equal(await findProgram('script', env), null);
    assert.equal(await findProgram('node', { Path: work }), path.join(work, 'node.cmd'));
});

test('arguments reach a .cmd program unchanged, and none of them runs as a command', windowsOnly, async (t) => {
    const { bin, work, env } = await setup(t);
    const args = [
        'acp', '', 'two words', '&echo INJECTED', '& echo INJECTED > hacked.txt', '|more', '<in', '>hacked.txt', '^', 'a^&b', '(x)',
        'C:\\folder\\', 'ends\\\\', "it's", '--key=value', 'a,b;c', '*.cmd', '~', 'żółć 日本'
    ];
    assert.deepEqual(JSON.parse(await run(path.join(bin, 'print.cmd'), args, work, env)), args);
    assert.deepEqual(await fs.readdir(work), ['node.cmd']);
});

test('what cannot be quoted safely is refused before anything starts', windowsOnly, async (t) => {
    const { bin, work, env } = await setup(t);
    for (const bad of ['"&echo INJECTED&"', '%PATH%', '!PATH!', 'a\nb', 'a\rb', 'a\0b']) {
        assert.throws(() => startProgram(path.join(bin, 'print.cmd'), ['ok', bad], work, env), /cannot safely start/, JSON.stringify(bad));
    }
    assert.throws(() => startProgram(path.join(bin, '%TEMP%', 'print.cmd'), [], work, env), /cannot safely start/);
    // A real program needs no shell, so nothing is refused.
    const args = ['-e', 'console.log(JSON.stringify(process.argv.slice(1)))', '"&echo INJECTED&"', '%PATH%'];
    assert.deepEqual(JSON.parse(await run(process.execPath, args, work, env)), args.slice(2));
});

test('an agent behind a .cmd file chats, and programs it starts do not hang on its input', windowsOnly, async (t) => {
    const { chat } = startAgent(await setup(t));
    assert.equal(await chat('hello'), 'Hi there');
    assert.equal(await chat('inherit'), 'exit 0');
});

test('stopping a stubborn agent behind a .cmd file stops everything it started', windowsOnly, async (t) => {
    const { backend, chat } = startAgent(await setup(t), { stubborn: true });
    const childPid = Number(await chat('child'));
    const agentPid = Number((await chat('pid')));
    assert.deepEqual([childPid, agentPid].map(isAlive), [true, true]);
    await backend.shutdown();
    for (let i = 0; i < 40 && [childPid, agentPid].some(isAlive); i++) await sleep(50);
    assert.deepEqual([childPid, agentPid].map(isAlive), [false, false]);
});

test('a .cmd program that finishes when its input closes is not killed', windowsOnly, async (t) => {
    const { bin, work, env } = await setup(t);
    const child = startProgram(path.join(bin, 'agent.cmd'), [], work, env);
    await sleep(300);
    await stopProgram(child, 10_000);
    assert.equal(child.exitCode, 0);
});
