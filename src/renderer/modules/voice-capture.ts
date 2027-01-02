/**
 * The microphone as samples at the rate that speech models want. It runs on the audio thread, so a covered window does
 * not stop it, as happened to the animation loop that listened before.
 */
import { RATE } from './speech-end.js';

export async function captureVoice(stream: MediaStream, onSamples: (samples: Float32Array) => void) {
    const context = new AudioContext({ sampleRate: RATE });
    await context.audioWorklet.addModule(new URL('./voice-worklet.js', import.meta.url).href);
    const source = context.createMediaStreamSource(stream);
    const tap = new AudioWorkletNode(context, 'voice-tap', { numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit' });
    tap.port.onmessage = ({ data }) => onSamples(data);
    // A node that leads nowhere is not run. This one gives silence.
    source.connect(tap).connect(context.destination);
    if (context.state === 'suspended') await context.resume();
    return () => {
        tap.port.onmessage = null;
        source.disconnect();
        void context.close();
    };
}
