/**
 * The program that makes the sound of the local voices. DRAM starts it beside itself (speaker.ts), so that the work
 * never holds up a window and a crash in the speech library never ends DRAM.
 *
 * One message in, one out: {id, folder} loads the model. With text, voice and language it also answers with a WAV.
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import { wavOf } from './wav.js';

/** How often the model goes over the sound. The voices were chosen by ear at 8. Fewer is faster and rougher. */
const STEPS = 8;
const SPEED = 1.05;
/** The model speaks softly: its loudest sample is about 0.35. The same loudness for each sentence would shout a "Yes." */
const GAIN = 2;

// The library is CommonJS with a native part. It has no types.
const load = createRequire(import.meta.url);
let model: { folder: string; speaker: any } | null = null;

async function speakerOf(folder: string) {
    if (model?.folder === folder) return model.speaker;
    const file = (name: string) => path.join(folder, name);
    const speaker = await load('sherpa-onnx-node').OfflineTts.createAsync({
        model: {
            supertonic: {
                durationPredictor: file('duration_predictor.int8.onnx'), textEncoder: file('text_encoder.int8.onnx'),
                vectorEstimator: file('vector_estimator.int8.onnx'), vocoder: file('vocoder.int8.onnx'),
                ttsJson: file('tts.json'), unicodeIndexer: file('unicode_indexer.bin'), voiceStyle: file('voice.bin')
            },
            numThreads: 4, provider: 'cpu'
        }
    });
    model = { folder, speaker };
    return speaker;
}

async function answer({ id, folder, text, voice, language }: any) {
    try {
        const speaker = await speakerOf(folder);
        if (!text) return { id };
        const sound = await speaker.generateAsync({
            text, enableExternalBuffer: false, // Electron does not allow memory of its own beside the library's.
            generationConfig: { sid: voice, speed: SPEED, numSteps: STEPS, extra: { lang: language } }
        });
        if (!sound.samples.length) throw new Error('The voice made no sound.');
        return { id, wav: wavOf(sound.samples.map((sample: number) => sample * GAIN), sound.sampleRate) };
    } catch (error) {
        return { id, error: error.message };
    }
}

// One at a time: the model already uses several processors for a sentence.
let last: Promise<unknown> = Promise.resolve();
process.parentPort.on('message', ({ data }) => {
    last = last.then(async () => process.parentPort.postMessage(await answer(data)));
});
