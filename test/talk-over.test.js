/** Talking over a spoken reply: whose words they are, and what of the reply is still read. */
import assert from 'node:assert/strict';
import test from 'node:test';

const played = [];
let sounds = [];
globalThis.window = {
    dram: {
        storage: { get: async (key) => ({ 'settings.ttsProvider': 'local' })[key] },
        util: { generateTTS: async (text) => ({ success: true, dataUri: text }) }
    }
};
globalThis.speechSynthesis = { cancel() { } };
globalThis.Audio = class {
    constructor(uri) { this.uri = uri; }
    async play() { played.push(this.uri); sounds.push(this); }
    pause() { }
};
const { RATE } = await import('../runtime/renderer/modules/speech-end.js');
const { TalkOver } = await import('../runtime/renderer/modules/talk-over.js');
const { VoiceListener } = await import('../runtime/renderer/modules/voice-listener.js');
const { getPlaybackState, queueVoiceResponse, resetPlayback } = await import('../runtime/renderer/modules/voice-playback.js');

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
const SAID = 'The capital of France is Paris, and it is a large city.';

function judge() {
    let cuts = 0;
    return { over: new TalkOver(() => { cuts++; }), cuts: () => cuts };
}

test('words that DRAM says itself never cut the reply, also when one is misheard', () => {
    const { over, cuts } = judge();
    assert.equal(over.draft('capital of France is', SAID), 'echo');
    assert.equal(over.finished('The capital of France is Harris.', SAID, false), false);
    assert.equal(over.finished('', SAID, false), false);
    assert.equal(cuts(), 0);
});

test('the start of a sentence is not taken for an echo or a noise', () => {
    const { over, cuts } = judge();
    assert.deepEqual([over.draft('The', SAID), over.draft('you', SAID), cuts()], ['unsure', 'unsure', 0]);
    assert.deepEqual([over.draft('The second one', SAID), cuts()], ['user', 1]);
    // It stays the user's, whatever the last words are, and the next sentence is judged anew.
    assert.equal(over.finished('Paris is large', SAID, false), true);
    assert.equal(over.finished('Paris is large', SAID, false), false);
});

test('one new word is enough at the end of a sentence, and so is a press on send', () => {
    const { over, cuts } = judge();
    assert.equal(over.finished('Stop.', SAID, false), true);
    assert.equal(over.finished('Paris', SAID, true), true);
    assert.equal(cuts(), 2);
});

test('an answer that repeats the reply counts when DRAM was quiet', () => {
    const { over } = judge();
    assert.equal(over.draft('Paris', ''), 'user');
    assert.equal(over.finished('Paris', '', false), true);
});

test('words are found in a language without spaces', () => {
    assert.equal(judge().over.finished('请停一下', '巴黎是一个大城市', false), true);
});

const tone = (seconds, peak) => Float32Array.from({ length: seconds * RATE }, (_, i) => peak * Math.sin(i * 0.3));

for (const fast of [true, false]) {
    test(`a sentence comes with what DRAM said during it, and with nothing from before it (${fast ? 'fast' : 'slow'})`, async () => {
        const words = [];
        const listener = new VoiceListener({
            isFast: () => fast, decode: async () => 'words', onDraft() { }, onError: assert.fail, onWords: (_text, _asked, said) => words.push(said)
        });
        const hear = async (seconds, peak, saying) => {
            const samples = tone(seconds, peak);
            for (let at = 0; at < samples.length; at += 1024) { listener.hear(samples.slice(at, at + 1024), saying); await new Promise(setImmediate); }
        };
        await hear(1, 0.001, 'One.');
        await hear(1, 0.2, 'Two.');
        await hear(1, 0.2, 'Three.');
        await hear(1, 0.001);
        await hear(1, 0.001, 'Four.');
        await hear(0.1, 0.001);
        await hear(1, 0.2);
        await hear(1, 0.001);
        assert.deepEqual(words, ['Two. Three.', '']);
    });
}

test('the playback says what sounds now, and a cut also drops a sentence on its way', async () => {
    const on = { isVoiceActive: true };
    void queueVoiceResponse('One.', on);
    void queueVoiceResponse('Two.', on);
    await settle();
    assert.equal(getPlaybackState().saying, 'One.');
    sounds[0].onended();
    await settle();
    assert.equal(getPlaybackState().saying, 'One. Two.');
    void queueVoiceResponse('Three.', on);
    resetPlayback();
    await settle();
    assert.deepEqual([played, getPlaybackState().saying, getPlaybackState().isPlayingAudio], [['One.', 'Two.'], '', false]);
    void queueVoiceResponse('Four.', on);
    await settle();
    assert.equal(played.at(-1), 'Four.');
    resetPlayback();
});

test('the rest of a reply that was talked over is not read, and the next reply is', async () => {
    const { hushReply, processTtsStreaming, resetTtsBuffer } = await import('../runtime/renderer/modules/tts-handler.js');
    const read = [];
    const say = (text, final, run) => processTtsStreaming(text, final, run, (sentence) => read.push(sentence));
    await say('One. Tw', false, 'a');
    hushReply();
    await say('o. Three. ', false, 'a');
    await say('New. ', false, 'b');
    await say('Four. ', false, 'a');
    await say(null, true, 'a');
    await say('Newer.', true, 'b');
    // An engine without run ids, and a cut when the reply had come in already.
    await say('Five. Six', false, null);
    hushReply();
    await say(' seven.', true, null);
    await say('Eight.', true, null);
    hushReply();
    await say('Nine.', true, null);
    assert.deepEqual(read, ['One.', 'New.', 'Newer.', 'Five.', 'Eight.', 'Nine.']);
    resetTtsBuffer();
});
