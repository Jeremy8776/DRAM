/**
 * Decides when a sentence into an open microphone is over: somebody has spoken, and has then been quiet for END.
 *
 * At PAUSE it is worth starting on the words, so that they are ready if END comes. The times are from Jeremy's translator
 * app, on 19 real replies: 0.6 s of quiet cut none of them and 0.4 s cut two. There is no voice detector here, only
 * loudness, so what counts as speech must be well above the room and not far below the loudest speech of the sentence.
 * Noise can still pass: the speech model settles that, by finding no words.
 *
 * Invariants: 'done' never comes before SPOKEN of speech, and speech after 'paused' or 'done' takes either back.
 */
export const RATE = 16000;
/** Samples judged at a time: 32 ms. */
export const WINDOW = 512;

const PAUSE = RATE * 0.3;
const END = RATE * 0.6;
const SPOKEN = RATE * 0.2;
/** Windows in the level. It follows a syllable and not a click, and falls 0.1 s after the last sound. */
const SMOOTH = 3;
/** Mean square ratios: 9 dB over the room, and 20 dB below the loudest speech. */
const ABOVE_ROOM = 8;
const BELOW_LOUDEST = 0.01;
/** -50 dBFS. Digital silence has no room noise to compare with. */
const FLOOR = 1e-5;
/** The room's level climbs 2 dB a second, so a fan that starts is not speech for ever. Any gap between words takes it back. */
const CLIMB = 10 ** (0.2 * WINDOW / RATE);

export type Heard = 'nothing' | 'paused' | 'done';

export class SpeechEnd {
    /** Whether someone is speaking, as of the last window. */
    talking = false;
    private filled = 0;
    private power = 0;
    private powers: number[] = [];
    private room = Infinity;
    private loudest = 0;
    private voiced = 0;
    private quiet = 0;
    private said: Heard = 'nothing';

    /** Whether there has been enough speech for a sentence. */
    get spoken() { return this.voiced >= SPOKEN; }

    /** Whether sound that may be speech has begun, so that the sound from here on must be kept. */
    get begun() { return this.voiced > 0; }

    /** Hears the next samples and gives the furthest thing that they decided. Each is given once. */
    hear(samples: Float32Array): Heard {
        let decided: Heard = 'nothing';
        for (const sample of samples) {
            this.power += sample * sample;
            if (++this.filled < WINDOW) continue;
            const now = this.judge(this.power / WINDOW);
            this.filled = this.power = 0;
            if (now !== 'nothing') decided = now;
            else if (this.talking) decided = 'nothing';
        }
        return decided;
    }

    /** Starts on the next sentence. What is known of the room stays. */
    next() {
        this.loudest = this.voiced = this.quiet = 0;
        this.said = 'nothing';
    }

    private judge(power: number): Heard {
        this.powers = [...this.powers, power].slice(-SMOOTH);
        const level = this.powers.reduce((sum, one) => sum + one, 0) / this.powers.length;
        // Judged against the room before this window: the first window of a sentence is not the room.
        this.talking = level > Math.max(FLOOR, this.loudest * BELOW_LOUDEST, Number.isFinite(this.room) ? this.room * ABOVE_ROOM : 0);
        this.room = Math.min(this.room * CLIMB, Math.max(level, FLOOR / ABOVE_ROOM));
        if (this.talking) {
            this.loudest = Math.max(this.loudest, level);
            this.voiced += WINDOW;
            this.quiet = 0;
            this.said = 'nothing';
            return 'nothing';
        }
        this.quiet += WINDOW;
        if (!this.spoken) {
            if (this.quiet >= END) this.next(); // A click, not a word.
            return 'nothing';
        }
        const now = this.quiet >= END ? 'done' : this.quiet >= PAUSE ? 'paused' : 'nothing';
        if (now === this.said) return 'nothing';
        this.said = now;
        return now;
    }
}
