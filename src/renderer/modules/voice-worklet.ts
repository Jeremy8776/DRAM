/** Runs on the audio thread: passes the microphone on in pieces of 64 ms. See voice-capture.ts. */
declare const registerProcessor: (name: string, processor: unknown) => void;
declare const AudioWorkletProcessor: { new(): { port: MessagePort } };

const PIECE = 1024;

registerProcessor('voice-tap', class extends AudioWorkletProcessor {
    private piece = new Float32Array(PIECE);
    private filled = 0;

    process([input]: Float32Array[][]) {
        for (const sample of input?.[0] ?? []) {
            this.piece[this.filled++] = sample;
            if (this.filled < PIECE) continue;
            this.port.postMessage(this.piece, [this.piece.buffer]);
            this.piece = new Float32Array(PIECE);
            this.filled = 0;
        }
        return true;
    }
});
