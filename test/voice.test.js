/** Speech to words is DRAM's own work, so it must not depend on the agent of the chat. */
import assert from 'node:assert/strict';
import test from 'node:test';

import { transcribe } from '../runtime/main/speech.js';

const SOUND = Buffer.from('sound').toString('base64');

const listen = (transcribeAudio, config = {}) => (audio, options) => transcribe({ loadConfig: () => config, transcribeAudio }, audio, options);

test('a recording goes to DRAM itself, and the choices with it win over the config file', async () => {
    const calls = [];
    const config = { agents: { defaults: { voice: { stt: { provider: 'service', model: 'old', language: 'en' } } } }, env: { vars: { NAME: 'value' } } };
    const ask = listen(async (...args) => { calls.push(args); return ' hello \n'; }, config);
    assert.equal(await ask(SOUND, { provider: 'Local', model: 'base', mimeType: 'audio/wav' }), 'hello');
    assert.equal(calls[0][0].toString(), 'sound');
    assert.deepEqual(calls[0].slice(1), [{ provider: 'local', model: 'base', inputMimeType: 'audio/wav', language: 'en' }, { NAME: 'value' }]);
    await ask(SOUND);
    assert.deepEqual(calls[1][1], config.agents.defaults.voice.stt);
});

test('a recording that gives no words says why', async (t) => {
    await assert.rejects(listen(async () => { throw new Error('no program'); })(SOUND), /^Error: no program$/);
    await assert.rejects(listen(async () => 'never asked')('  '), /empty/);
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const slow = listen(() => new Promise(() => { }))(SOUND, { timeoutMs: 5000 });
    t.mock.timers.tick(5000);
    await assert.rejects(slow, /No words after 5 seconds/);
});
