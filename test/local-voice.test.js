/** The ten voices that DRAM brings itself: the download, the language, the sound file and the process that speaks. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { languageOf } from '../runtime/main/local-voice/language.js';
import { VoicePack } from '../runtime/main/local-voice/pack.js';
import { LocalSpeaker } from '../runtime/main/local-voice/speaker.js';
import { wavOf } from '../runtime/main/local-voice/wav.js';
import { showState } from '../runtime/renderer/modules/listeners/local-voice-settings.js';

const CONTENT = { 'a.bin': 'first file', 'b.bin': 'second' };
const files = Object.entries(CONTENT).map(([name, text]) => ({ name, bytes: text.length, sha256: createHash('sha256').update(text).digest('hex') }));
const answer = async (url) => new Response(CONTENT[url.split('/').at(-1)]);

async function packIn(t, more = {}) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dram-voice-'));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const states = [];
    return { root, states, pack: new VoicePack({ root, files, fetch: answer, onChange: (state) => states.push(state), ...more }) };
}

test('the voices are here only when every file is, and can be removed', async (t) => {
    const { root, states, pack } = await packIn(t);
    assert.deepEqual(await pack.state(), { state: 'absent', received: 0, total: 16 });
    await Promise.all([pack.get(), pack.get()]); // Two presses are one download.
    assert.equal(states.filter(({ state }) => state === 'ready').length, 1);
    assert.deepEqual(states.at(-2), { state: 'getting', received: 16, total: 16 });
    assert.equal((await pack.state()).state, 'ready');
    assert.deepEqual((await fs.readdir(pack.folder)).sort(), ['a.bin', 'b.bin']);
    assert.equal((await fs.readdir(root)).length, 1);
    await pack.remove();
    assert.equal((await pack.state()).state, 'absent');
    assert.deepEqual(await fs.readdir(root), []);
});

test('a wrong, refused or stopped download leaves nothing behind', async (t) => {
    const changed = await packIn(t, { fetch: async () => new Response('other') });
    await assert.rejects(changed.pack.get(), /does not match its published checksum/);
    const refused = await packIn(t, { fetch: async () => new Response('', { status: 503 }) });
    await assert.rejects(refused.pack.get(), /refused \(503\)/);
    const slow = await packIn(t, {
        fetch: (_url, { signal }) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
    });
    const got = assert.rejects(slow.pack.get(), /The download was stopped/);
    setTimeout(() => slow.pack.stop(), 50);
    await got;
    for (const { root, pack } of [changed, refused, slow]) {
        assert.equal((await pack.state()).state, 'absent');
        assert.deepEqual(await fs.readdir(root), []);
    }
});

test('a text is read in its own language, and refused when the voices cannot', () => {
    const cases = [
        ['Hello there.', 'en-GB', 'en'], ['Bonjour.', 'fr-FR', 'fr'], ['Hello.', 'ru-RU', 'en'], ['Hello.', 'th', 'en'], ['Привет', 'en-GB', 'ru'], ['Привіт', 'uk', 'uk'],
        ['こんにちは、世界', 'en', 'ja'], ['안녕', 'en', 'ko'], ['你好', 'zh-CN', null], ['สวัสดี', 'en', null], ['42', 'de-DE', 'de'], ['The angle α is small', 'en', 'en']
    ];
    for (const [text, own, language] of cases) assert.equal(languageOf(text, own), language, text);
});

test('samples become a WAV, and none of them wraps around', () => {
    const wav = wavOf(Float32Array.of(0, 1.5, -1.5, 0.5), 44100);
    assert.equal(wav.toString('latin1', 0, 4) + wav.toString('latin1', 8, 12), 'RIFFWAVE');
    assert.equal(wav.length, 52);
    assert.equal(wav.readUInt32LE(4), 44);
    assert.equal(wav.readUInt32LE(24), 44100);
    assert.deepEqual([0, 1, 2, 3].map((i) => wav.readInt16LE(44 + i * 2)), [0, 32767, -32767, 16384]);
});

/** A process that answers with `reply`, or never when it gives nothing. */
function speakerWith(reply, options) {
    const started = [];
    const speaker = new LocalSpeaker(() => {
        const child = Object.assign(new EventEmitter(), {
            sent: [], killed: 0, kill() { this.killed++; },
            postMessage(message) {
                this.sent.push(message);
                const answered = reply(message, child);
                if (answered) setImmediate(() => child.emit('message', { id: message.id, ...answered }));
            }
        });
        started.push(child);
        return child;
    }, options);
    return { speaker, started };
}

test('one process speaks every sentence, each with its own answer', async () => {
    const { speaker, started } = speakerWith(({ text }) => (text ? { wav: new TextEncoder().encode(text) } : {}));
    await speaker.warm('folder');
    const sounds = await Promise.all([speaker.speak('folder', 'One.', '3', 'en'), speaker.speak('folder', 'Two.', '99', 'en')]);
    assert.deepEqual(sounds.map(String), ['One.', 'Two.']);
    assert.equal(started.length, 1);
    assert.deepEqual(started[0].sent.map(({ voice }) => voice), [undefined, 3, 0]); // 99 is nobody, so the first voice speaks.
    await assert.rejects(speaker.speak('folder', '你好', '0', 'en'), /cannot read this language/);
    speaker.stop();
    assert.equal(started[0].killed, 1);
});

test('a process that dies, fails or hangs gives a reason, and the next sentence has a new one', async () => {
    const how = ['die', 'fail', 'hang', 'work'];
    const { speaker, started } = speakerWith((_message, child) => {
        const now = how.shift();
        if (now === 'die') setImmediate(() => child.emit('exit', 5));
        if (now === 'fail') return { error: 'No memory.' };
        return now === 'work' ? { wav: Buffer.from('sound') } : null;
    }, { timeoutMs: 50 });
    await assert.rejects(speaker.speak('f', 'Hi.', '0', 'en'), /ended with code 5/);
    await assert.rejects(speaker.speak('f', 'Hi.', '0', 'en'), /No memory/);
    await assert.rejects(speaker.speak('f', 'Hi.', '0', 'en'), /did not answer/);
    assert.equal(String(await speaker.speak('f', 'Hi.', '0', 'en')), 'sound');
    assert.equal(started.length, 3);
    speaker.stop();
});

test('a process without work is stopped', async () => {
    const { speaker, started } = speakerWith(() => ({}), { idleMs: 20 });
    await speaker.warm('folder');
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.equal(started[0].killed, 1);
});

test('the one button in Settings follows the state of the download', () => {
    const total = 145_296_838;
    assert.deepEqual(['absent', 'getting', 'ready'].map((state) => showState({ state, received: total / 2, total }).act), ['get', 'stop', 'remove']);
    assert.match(showState({ state: 'getting', received: total / 2, total }).text, /50% of 145\.3 MB/);
    assert.match(showState({ state: 'absent', received: 0, total }).text, /145\.3 MB, from Hugging Face/);
});
