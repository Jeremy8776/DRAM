/** Replies read aloud in the window: in order, without gaps, and never silent without a reason. */
import assert from 'node:assert/strict';
import test from 'node:test';

const settings = { 'settings.ttsProvider': 'local', 'settings.ttsVoiceLocal': '7' };
const events = [];
let sounds = [];
globalThis.window = {
    dram: {
        storage: { get: async (key) => settings[key] },
        util: { generateTTS: async (text, options) => { events.push(['make', text, options.provider, options.voice]); return { success: true, dataUri: text }; } },
        localVoice: { warm: async () => { events.push(['warm']); } }
    }
};
globalThis.speechSynthesis = { cancel() { } };
globalThis.Audio = class {
    constructor(uri) { this.uri = uri; }
    async play() { events.push(['play', this.uri]); sounds.push(this); }
    pause() { events.push(['pause', this.uri]); }
};
const { getPlaybackState, queueVoiceResponse, resetPlayback, warmVoice } = await import('../runtime/renderer/modules/voice-playback.js');
const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
const clear = () => { events.length = 0; sounds = []; };
const on = { isVoiceActive: true };

test('the next sentence is made while one plays, and only the next', async () => {
    clear();
    const read = queueVoiceResponse('**One.**', on);
    await settle();
    for (const text of ['Two.', '---', 'Three.']) void queueVoiceResponse(text, on);
    await settle();
    assert.deepEqual(events, [['make', 'One.', 'local', '7'], ['play', 'One.'], ['make', 'Two.', 'local', '7']]);
    sounds[0].onended();
    await settle();
    assert.deepEqual(events.slice(3), [['play', 'Two.'], ['make', 'Three.', 'local', '7']]);
    sounds[1].onended();
    await settle();
    sounds[2].onended();
    await read;
    assert.equal(events.filter(([what]) => what === 'make').length, 3);
    assert.equal(getPlaybackState().isPlayingAudio, false);
});

test('closing voice mode stops the sound and forgets the rest', async () => {
    clear();
    const read = queueVoiceResponse('One.', on);
    void queueVoiceResponse('Two.', on);
    await settle();
    resetPlayback();
    await read;
    await settle();
    assert.deepEqual(events.filter(([what]) => what !== 'make'), [['play', 'One.'], ['pause', 'One.']]);
});

test('the voice is loaded early only when it takes time to load', async () => {
    clear();
    await warmVoice();
    settings['settings.ttsProvider'] = 'computer';
    await warmVoice();
    assert.deepEqual(events, [['warm']]);
});
