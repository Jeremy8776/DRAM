/** Speech to words is DRAM's own work, so it must not depend on the agent of the chat. */
import assert from 'node:assert/strict';
import test from 'node:test';

import { transcribe, warmSpeech } from '../runtime/main/speech.js';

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

test('the loaded model answers first, and the slow program only when it cannot', async () => {
    const asked = [];
    const slow = { loadConfig: () => ({}), transcribeAudio: async (_sound, options) => { asked.push(options.provider ?? 'none'); return 'slow'; } };
    const worker = { warm: async () => { }, words: async (sound, model, { draft }) => `${sound} ${model}${draft ? ' draft' : ''}` };
    const broken = { warm: async () => { throw new Error('no Python'); }, words: async () => { throw new Error('no Python'); } };
    assert.equal(await transcribe(slow, SOUND, { draft: true }, worker), 'sound base draft');
    assert.equal(await transcribe(slow, SOUND, { provider: 'local', model: 'small' }, worker), 'sound small');
    assert.deepEqual(asked, []);
    assert.equal(await transcribe(slow, SOUND, {}, broken), 'slow');
    assert.equal(await transcribe(slow, SOUND, { provider: 'service' }, worker), 'slow');
    assert.deepEqual(asked, ['none', 'service']);
    // A draft must not start a program for itself, or cost money at a service.
    assert.equal(await transcribe(slow, SOUND, { draft: true }, broken), '');
    assert.equal(await transcribe(slow, SOUND, { draft: true, provider: 'service' }, worker), '');
    assert.equal(asked.length, 2);
    assert.equal(await warmSpeech(slow, worker, {}), null);
    assert.equal(await warmSpeech(slow, broken, {}), 'no Python');
    assert.match(await warmSpeech(slow, worker, { provider: 'service' }), /service/);
});
