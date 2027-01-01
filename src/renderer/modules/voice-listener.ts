/**
 * Turns an open microphone into sentences.
 *
 * With a fast way to words (isFast), the work starts at a short pause and the words go out when the quiet has lasted long
 * enough, so the user hardly waits. Going on speaking before they are out takes the pause back, and the sentence goes on.
 * With a slow way, the quiet closes the sentence at once, and the next one is heard while the words are made.
 *
 * Invariants: no sound is dropped between two sentences; a sentence keeps LEAD of sound from before its first speech,
 * because a quiet first word starts under the loudness limit; sentences go out in the order in which they were said.
 */
import { RATE, SpeechEnd } from './speech-end.js';

const LEAD = RATE;
/** Kept of the quiet after a sentence, as the start of the next. Shorter than that quiet, or its last word comes twice. */
const TAIL = RATE * 0.3;
const DRAFT_EVERY = RATE / 2;
/** Slower than this, a draft would hold up the words that count. */
const DRAFT_TOO_SLOW_MS = 400;
const LONGEST = RATE * 90;

export type ListenerParams = {
    /** The words in these samples. A draft is a quick guess to look at. */
    decode(samples: Float32Array, options: { draft: boolean }): Promise<string>;
    isFast(): boolean;
    /** A finished sentence. Empty when nobody said a word; `asked` is true when the user pressed send for it. */
    onWords(text: string, asked: boolean): void;
    onDraft(text: string): void;
    onError(error: Error): void;
    /** A slow sentence is on its way to words. */
    onWork?(): void;
};

type Answer = { text?: string; error?: Error };

export class VoiceListener {
    private end = new SpeechEnd();
    private chunks: Float32Array[] = [];
    private length = 0;
    private answer: Answer | null = null;
    private isDone = false;
    private isAsked = false;
    private drafted = 0;
    private drafting = false;
    private draftsAreSlow = false;
    private sentence = 0;
    private sending: Promise<void> = Promise.resolve();

    constructor(private params: ListenerParams) { }

    /** Whether somebody is in the middle of a sentence. */
    get isBusy() { return this.end.spoken; }

    hear(samples: Float32Array) {
        this.chunks.push(samples);
        this.length += samples.length;
        const heard = this.end.hear(samples);
        if (!this.end.begun) this.keep(LEAD);
        if (this.answer && this.end.talking && !this.isAsked) { // They go on speaking.
            this.answer = null;
            this.isDone = false;
        }
        if (heard === 'done' || this.length >= LONGEST) this.finish();
        else if (heard === 'paused' && this.params.isFast()) this.answer ??= this.work();
        else if (this.end.talking && this.end.spoken) void this.draft();
    }

    /** The user says that the sentence is over. */
    send() {
        this.isAsked = true;
        this.finish();
    }

    /** Forgets what was heard, for example because DRAM itself is speaking. */
    reset() {
        this.close(0);
    }

    private finish() {
        if (!this.params.isFast()) {
            const [samples, asked] = [this.sound(), this.isAsked];
            this.close(TAIL);
            this.params.onWork?.();
            const words = this.params.decode(samples, { draft: false });
            words.catch(() => { /* Told below, in its turn. */ });
            this.sending = this.sending.then(async () => {
                try { this.params.onWords(await words, asked); } catch (error) { this.params.onError(error); }
            });
            return;
        }
        this.isDone = true;
        this.answer ??= this.work();
        this.settle(this.answer);
    }

    private work(): Answer {
        const answer: Answer = {};
        this.params.decode(this.sound(), { draft: false })
            .then((text) => { answer.text = text; }, (error) => { answer.error = error; })
            .then(() => this.settle(answer));
        return answer;
    }

    private settle(answer: Answer) {
        if (this.answer !== answer || (answer.text === undefined && !answer.error)) return;
        if (!this.isDone) {
            if (answer.text) this.params.onDraft(answer.text);
            return;
        }
        const asked = this.isAsked;
        this.close(TAIL);
        if (answer.error) this.params.onError(answer.error); else this.params.onWords(answer.text, asked);
    }

    private async draft() {
        if (this.drafting || this.draftsAreSlow || !this.params.isFast() || this.length - this.drafted < DRAFT_EVERY) return;
        const { sentence } = this;
        this.drafted = this.length;
        this.drafting = true;
        const from = performance.now();
        try {
            const text = await this.params.decode(this.sound(), { draft: true });
            this.draftsAreSlow = performance.now() - from > DRAFT_TOO_SLOW_MS;
            if (text && sentence === this.sentence) this.params.onDraft(text);
        } catch { /* The finished sentence says what is wrong. */ } finally {
            this.drafting = false;
        }
    }

    private close(kept: number) {
        this.end.next();
        this.keep(kept);
        this.answer = null;
        this.isDone = this.isAsked = false;
        this.drafted = 0;
        this.sentence++;
    }

    /** Drops all but the newest samples, to the nearest chunk. */
    private keep(count: number) {
        while (this.chunks.length && this.length - this.chunks[0].length >= count) this.length -= this.chunks.shift().length;
    }

    private sound() {
        const all = new Float32Array(this.length);
        let at = 0;
        for (const chunk of this.chunks) { all.set(chunk, at); at += chunk.length; }
        return all;
    }
}
