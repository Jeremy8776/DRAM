/** The test of an agent, against a fake one: a real process and the real protocol, no model and no network. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { probeAgent } from '../runtime/main/engine/backends/acp-probe.js';
import { readReport, signInText } from '../runtime/main/engine/backends/acp-report.js';

const AGENT = fileURLToPath(new URL('./helpers/fake-acp-agent.mjs', import.meta.url));
const isAlive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** Runs the test and then checks what the agent was asked, and that it is gone. */
async function probe(t, options = {}, deps = {}, asked = ['initialize']) {
    const folder = await fs.mkdtemp(path.join(tmpdir(), 'dram probe '));
    t.after(() => fs.rm(folder, { recursive: true, force: true }));
    const log = path.join(folder, 'asked.txt');
    const env = { ...process.env, FAKE_ACP: JSON.stringify({ ...options, log }) };
    try {
        return await probeAgent({ name: 'Fake', file: process.execPath, args: [AGENT], folder, env }, { version: '0.0.0', debugLog: () => { }, ...deps });
    } finally {
        const lines = (await fs.readFile(log, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).map((line) => line.split(' '));
        assert.deepEqual(lines.map(([, method]) => method), asked);
        for (const [pid] of lines) assert.equal(isAlive(Number(pid)), false, 'the program still runs');
    }
}

test('a good agent says what it can do, is asked nothing else, and is stopped', async (t) => {
    const report = await probe(t, { agentInfo: { name: 'fake', title: 'Fake\nAgent', version: '1.2.3' }, noise: true });
    assert.ok(Date.now() - Date.parse(report.testedAt) < 60_000);
    assert.deepEqual({ ...report, testedAt: '' }, {
        testedAt: '', name: 'Fake Agent', version: '1.2.3', images: true, reopens: 'whole', webTools: false, needsSignIn: null, signIn: []
    });
});

test('an agent with another version of the protocol does not pass', async (t) => {
    await assert.rejects(probe(t, { protocolVersion: 2 }), /Fake uses ACP version 2. DRAM supports version 1/);
});

test('an agent that stays silent does not pass, and is stopped even when it will not listen', async (t) => {
    await assert.rejects(probe(t, { silent: true, stubborn: true }, { timeoutMs: 1000 }), /Fake started but gave no answer in 1 seconds. It may not speak ACP/);
});

test('an agent that crashes gives its last error line', async (t) => {
    await assert.rejects(probe(t, { crash: true }), /^Error: Fake stopped unexpectedly \(code 3\): no licence file$/);
});

test('a program that cannot start gives the reason', async (t) => {
    const missing = path.join(tmpdir(), 'not-there.exe');
    await assert.rejects(probeAgent({ name: 'Fake', file: missing, args: [], folder: tmpdir(), env: process.env }, { version: '0', debugLog: () => { } }), /could not start/);
    void t;
});

test('an agent that needs a sign-in passes, with its own words on how', async (t) => {
    const capabilities = { auth: { status: {} }, sessionCapabilities: { resume: {} } };
    const authMethods = [{ id: 'web', name: 'Web login', description: 'Opens a page' }, { id: 'key' }, {}, null];
    const report = await probe(t, { capabilities, authMethods, authState: 'unauthenticated' }, {}, ['initialize', 'auth/status']);
    assert.equal(report.needsSignIn, true);
    assert.equal(report.reopens, 'silent');
    assert.deepEqual(report.signIn, [{ name: 'Web login', description: 'Opens a page', id: 'web' }, { name: 'key', description: '', id: 'key' }]);
    assert.equal(signInText(report.signIn), 'It offers: Web login (Opens a page); key. Sign in there, then try again.');
    assert.ok(!JSON.stringify(report).includes('example.com'), 'the account is not kept');
});

test('the agent signs the user in, in the way that they picked', async (t) => {
    const authMethods = [{ id: 'web', name: 'Web' }, { id: 'env', name: 'Key', type: 'env_var' }, { id: 'tty', name: 'Terminal', type: 'terminal' }];
    const asked = ['initialize', 'authenticate'];
    const capabilities = { auth: { status: {} } };
    const report = await probe(t, { authMethods, capabilities, authState: 'unauthenticated' }, { signInWith: 'web' }, [...asked, 'auth/status']);
    assert.deepEqual([report.needsSignIn, report.signIn.map(({ id }) => id)], [false, ['web', undefined, undefined]]);
    assert.equal((await probe(t, { authMethods }, { signInWith: 'web' }, asked)).needsSignIn, false, 'one that cannot be asked');
    for (const other of ['env', 'gone']) await assert.rejects(probe(t, { authMethods }, { signInWith: other }), /does not offer this way/);
    await assert.rejects(probe(t, { authMethods, refuses: true }, { signInWith: 'web' }, asked), /The page was closed/);
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 1000);
    await assert.rejects(probe(t, { authMethods, waits: true }, { signInWith: 'web', signal: controller.signal }, asked), /The sign-in was stopped/);
});

test('the user can stop the test', async (t) => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 1500);
    await assert.rejects(probe(t, { silent: true }, { signal: controller.signal }), /The test was stopped/);
    await assert.rejects(probe(t, {}, { signal: AbortSignal.abort() }, []), /abort/i);
});

test('a state that DRAM does not know, and an empty answer, claim nothing', () => {
    const now = new Date(0);
    assert.equal(readReport({}, 'not_required', now).needsSignIn, false);
    assert.equal(readReport({}, '_odd', now).needsSignIn, null);
    assert.deepEqual(readReport(null, null, now), {
        testedAt: '1970-01-01T00:00:00.000Z', name: '', version: '', images: false, reopens: 'no', webTools: false, needsSignIn: null, signIn: []
    });
});
