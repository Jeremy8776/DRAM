/** When a sentence is over, and what is sent of it. Sound is made here: speech is a loud tone and the room a quiet one. */
import assert from 'node:assert/strict';
import test from 'node:test';

import { RATE, SpeechEnd } from '../runtime/renderer/modules/speech-end.js';
import { VoiceListener } from '../runtime/renderer/modules/voice-listener.js';
import { wavBase64 } from '../runtime/renderer/modules/voice-utils.js';

const PIECE = 1024;
/** Sound of one loudness: [seconds, peak]. Speech is about 0.2 and a silent room 0.001. */
const sound = (...parts) => Float32Array.from(parts.flatMap(([seconds, peak]) => Array.from({ length: Math.round(seconds * RATE) }, (_, i) => peak * Math.sin(i * 0.3))));
const [TALK, ROOM] = [0.2, 0.001];
const settle = () => new Promise((resolve) => setImmediate(resolve));

/** When each decision came, in seconds from the start. */
function decisions(samples, end = new SpeechEnd()) {
    const found = [];
    for (let at = 0; at < samples.length; at += 160) {
        const heard = end.hear(samples.subarray(at, at + 160));
        if (heard !== 'nothing') found.push([heard, (at + 160) / RATE]);
    }
    return found;
}

test('a short quiet is a pause, a longer one the end', () => {
    const [paused, done, ...more] = decisions(sound([1, ROOM], [1, TALK], [2, ROOM]));
    assert.deepEqual([paused[0], done[0], more], ['paused', 'done', []]);
    assert.ok(paused[1] > 2.3 && paused[1] < 2.5, `paused at ${paused[1]}`);
    assert.ok(done[1] > 2.6 && done[1] < 2.8, `done at ${done[1]}`);
});

test('going on speaking takes the pause back', () => {
    const found = decisions(sound([1, ROOM], [1, TALK], [0.45, ROOM], [1, TALK], [1, ROOM]));
    assert.deepEqual(found.map(([name]) => name), ['paused', 'paused', 'done']);
    assert.ok(found[2][1] > 4);
});

test('clicks, silence and a steady noise are not a sentence, and speech over that noise is', () => {
    assert.deepEqual(decisions(sound([1, 0], [0.05, TALK], [1, 0], [0.05, TALK], [1, 0])), []);
    assert.deepEqual(decisions(sound([5, 0.02])), []);
    assert.deepEqual(decisions(sound([3, 0.02], [1, TALK], [1, 0.02])).map(([name]) => name), ['paused', 'done']);
    // A fan that starts is loud against the room before it, but not for ever.
    assert.equal(decisions(sound([1, ROOM], [12, 0.03])).at(-1)?.[0], 'done');
});

function listen({ fast = true, decode } = {}) {
    const log = { asked: [], words: [], drafts: [], errors: [] };
    const listener = new VoiceListener({
        isFast: () => fast,
        decode: async (samples, { draft }) => { log.asked.push({ draft, samples }); return decode ? decode(samples, draft) : 'words'; },
        onWords: (text, asked) => log.words.push(asked ? [text, 'asked'] : text),
        onDraft: (text) => log.drafts.push(text),
        onError: (error) => log.errors.push(error.message)
    });
    const hear = async (...parts) => {
        const samples = sound(...parts);
        for (let at = 0; at < samples.length; at += PIECE) { listener.hear(samples.slice(at, at + PIECE)); await settle(); }
    };
    const whole = () => log.asked.filter(({ draft }) => !draft).map(({ samples }) => samples);
    return { listener, log, hear, whole };
}

test('the words are asked for at the pause and go out at the end, with a second of sound from before', async () => {
    const { log, hear, whole } = listen();
    await hear([4, ROOM], [1, TALK], [0.5, ROOM]);
    assert.equal(whole().length, 1);
    assert.deepEqual(log.words, []);
    await hear([0.3, ROOM]);
    assert.deepEqual(log.words, ['words']);
    assert.equal(whole().length, 1, 'the work is not done twice');
    const seconds = whole()[0].length / RATE;
    assert.ok(seconds > 2.3 && seconds < 2.6, `${seconds} s: 1 before, 1 of speech, and the pause`);
    assert.ok(log.asked.some(({ draft }) => draft) && log.drafts.length, 'words on screen while speaking');
});

test('going on speaking keeps one sentence whole, also when the quiet was long but the words were not out', async () => {
    const waiting = [];
    const { log, hear, whole } = listen({ decode: (_samples, draft) => (draft ? '' : new Promise((resolve) => waiting.push(resolve))) });
    await hear([1, ROOM], [1, TALK], [0.8, ROOM], [1, TALK], [0.8, ROOM]);
    assert.equal(waiting.length, 2);
    waiting[0]('half'); await settle();
    assert.deepEqual(log.words, []);
    waiting[1]('the whole'); await settle();
    assert.deepEqual(log.words, ['the whole']);
    assert.ok(whole()[1].length > whole()[0].length + RATE);
});

test('the next sentence does not begin with the end of the last', async () => {
    const { log, hear, whole } = listen();
    await hear([1, ROOM], [1, TALK], [0.8, ROOM], [1, TALK], [1, ROOM]);
    assert.deepEqual(log.words, ['words', 'words']);
    const loudUntil = whole()[1].findIndex((_, i, all) => i % 160 === 0 && Math.max(...all.subarray(i, i + 160)) > 0.1);
    assert.ok(loudUntil > RATE * 0.2, 'it starts in the quiet between them');
});

test('a slow way to words closes the sentence at once and loses nothing of the next', async () => {
    const waiting = [];
    const { log, hear } = listen({ fast: false, decode: () => new Promise((resolve, reject) => waiting.push({ resolve, reject })) });
    await hear([1, ROOM], [1, TALK], [0.8, ROOM], [1, TALK], [0.8, ROOM], [1, TALK], [0.8, ROOM]);
    assert.equal(waiting.length, 3);
    assert.ok(log.asked.every(({ draft }) => !draft));
    waiting[2].resolve('three'); waiting[0].resolve('one'); waiting[1].reject(new Error('no program')); await settle();
    assert.deepEqual([log.words, log.errors], [['one', 'three'], ['no program']]);
});

test('send does not wait for the quiet, and a reset forgets what was heard', async () => {
    const { listener, log, hear } = listen();
    await hear([1, ROOM], [0.5, TALK]);
    assert.ok(listener.isBusy);
    listener.send(); await settle();
    assert.deepEqual(log.words, [['words', 'asked']]);
    await hear([0.5, ROOM], [1, TALK]);
    listener.reset();
    await hear([2, ROOM]);
    assert.equal(log.words.length, 1);
    assert.equal(listener.isBusy, false);
});

test('samples become a WAV file that says what it is', () => {
    const file = Buffer.from(wavBase64(Float32Array.from([0, 1, -1, 2])), 'base64');
    assert.equal(file.toString('latin1', 0, 4) + file.toString('latin1', 8, 16), 'RIFFWAVEfmt ');
    assert.deepEqual([file.readUInt16LE(22), file.readUInt32LE(24), file.readUInt16LE(34), file.readUInt32LE(40)], [1, RATE, 16, 8]);
    assert.deepEqual([0, 1, 2, 3].map((i) => file.readInt16LE(44 + i * 2)), [0, 32767, -32767, 32767]);
});
