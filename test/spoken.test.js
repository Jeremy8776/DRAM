/** Replies read aloud: cut into sentences, with a service or with the voice of this computer. */
import assert from 'node:assert/strict';
import test from 'node:test';

import { isSpeechService, speakWithService } from '../runtime/main/spoken.js';
import { pickVoice } from '../runtime/renderer/modules/computer-voice.js';
import { takeSentences } from '../runtime/renderer/modules/tts-handler.js';

test('a reply is read sentence by sentence, each once, as it comes in', () => {
    assert.deepEqual(takeSentences('You said: Hello.\r\nThe door is open. And'), { sentences: ['You said: Hello.', 'The door is open.'], rest: 'And' });
    assert.deepEqual(takeSentences('Version 3.5 is out'), { sentences: [], rest: 'Version 3.5 is out' });
    // The next piece may still belong to it, as in "3." and "5".
    assert.deepEqual(takeSentences('It is 3.'), { sentences: [], rest: 'It is 3.' });
    assert.deepEqual(takeSentences('\n\n# Title\nReally?! "Yes." No'), { sentences: ['# Title', 'Really?!', '"Yes."'], rest: 'No' });
});

test('a service speaks with the key of the user, and says why when it does not', async () => {
    const asked = [];
    const send = async (url, { headers, body }) => { asked.push([url, headers, JSON.parse(body)]); return new Response('sound'); };
    const keyOf = async (name) => ({ 'settings.apiKeyOpenAI': ' key-1 ', 'settings.apiKeyElevenLabs': 'key-2' })[name];
    assert.equal(String(await speakWithService('openai', 'Hi.', 'onyx', keyOf, send)), 'sound');
    await speakWithService('elevenlabs', 'Hi.', 'a/b', keyOf, send);
    assert.equal(asked[0][1].Authorization, 'Bearer key-1');
    assert.deepEqual([asked[0][2].input, asked[0][2].voice], ['Hi.', 'onyx']);
    assert.match(asked[1][0], /text-to-speech\/a%2Fb\?/);
    assert.equal(asked[1][1]['xi-api-key'], 'key-2');
    await assert.rejects(speakWithService('openai', 'Hi.', '', async () => '', send), /no OpenAI key in Settings/);
    await assert.rejects(speakWithService('openai', 'Hi.', '', keyOf, async () => new Response('', { status: 401 })), /refused to speak \(401\)/);
    assert.deepEqual(['openai', 'edge', 'computer', 'toString', undefined].map(isSpeechService), [true, false, false, false, false]);
});

test('the voice of this computer is in the language of the user and keeps the text here', () => {
    const voice = (name, lang, more = {}) => ({ name, lang, localService: true, default: false, ...more });
    const all = [voice('Online', 'en-GB', { localService: false }), voice('David', 'en-US', { default: true }), voice('Hazel', 'en-GB'), voice('Hedda', 'de_DE')];
    assert.equal(pickVoice(all, 'en-GB').name, 'Hazel');
    assert.equal(pickVoice(all, 'en-AU').name, 'David');
    assert.equal(pickVoice(all, 'de').name, 'Hedda');
    assert.equal(pickVoice(all, 'fr-FR').name, 'David');
    assert.equal(pickVoice(all.slice(0, 1), 'en-GB'), null);
});
