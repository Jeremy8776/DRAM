/**
 * Speaks with the local voices, in a process of its own that stays loaded (speaker-process.ts).
 *
 * Invariants: one process at a time. It starts with the first request, and stops after idleMs without work and on stop().
 * A process that ends, or does not answer in time, fails what was asked of it, and the next request starts a new one.
 */
import { languageOf } from './language.js';

const IDLE_MS = 5 * 60_000;
const TIMEOUT_MS = 30_000;

/** The part of Electron's UtilityProcess that is used here. */
export interface SpeakerProcess {
    postMessage(message: object): void;
    on(event: 'message', listener: (message: any) => void): unknown;
    on(event: 'exit', listener: (code: number) => void): unknown;
    kill(): unknown;
}

type Asked = { resolve(wav: Uint8Array | undefined): void; reject(error: Error): void };

export class LocalSpeaker {
    private child: SpeakerProcess | null = null;
    private asked = new Map<number, Asked>();
    private last = 0;
    private idle: NodeJS.Timeout | undefined;

    constructor(private start: () => SpeakerProcess, private options: { idleMs?: number; timeoutMs?: number } = {}) { }

    /** Loads the model before the first sentence. */
    async warm(folder: string) {
        await this.ask({ folder });
    }

    /** The text as a WAV. Rejects with a reason that a user can act on. */
    async speak(folder: string, text: string, voice: string, preferredLanguage: string): Promise<Buffer> {
        const language = languageOf(text, preferredLanguage);
        if (!language) throw new Error('The voices of DRAM cannot read this language.');
        const number = Number(voice);
        const wav = await this.ask({ folder, text, voice: Number.isInteger(number) && number >= 0 && number < 10 ? number : 0, language });
        if (!wav) throw new Error('The voice gave no sound.');
        return Buffer.from(wav);
    }

    stop() {
        this.end(this.child, new Error('The voice was stopped.'));
    }

    private ask(request: object): Promise<Uint8Array | undefined> {
        const child = this.child ?? this.begin();
        this.rest();
        return new Promise((resolve, reject) => {
            const id = ++this.last;
            const late = setTimeout(() => this.end(child, new Error('The voice did not answer.')), this.options.timeoutMs ?? TIMEOUT_MS);
            this.asked.set(id, {
                resolve: (wav) => { clearTimeout(late); resolve(wav); },
                reject: (error) => { clearTimeout(late); reject(error); }
            });
            child.postMessage({ id, ...request });
        });
    }

    private begin(): SpeakerProcess {
        const child = this.child = this.start();
        child.on('message', ({ id, wav, error }) => {
            const asked = this.asked.get(id);
            this.asked.delete(id);
            if (error) asked?.reject(new Error(error)); else asked?.resolve(wav);
        });
        child.on('exit', (code) => this.end(child, new Error(`The voice ended with code ${code}.`)));
        return child;
    }

    private end(child: SpeakerProcess | null, reason: Error) {
        if (!child || this.child !== child) return;
        this.child = null;
        clearTimeout(this.idle);
        const waiting = [...this.asked.values()];
        this.asked.clear();
        for (const { reject } of waiting) reject(reason);
        child.kill();
    }

    private rest() {
        clearTimeout(this.idle);
        this.idle = setTimeout(() => { if (this.asked.size) this.rest(); else this.stop(); }, this.options.idleMs ?? IDLE_MS);
        this.idle.unref();
    }
}
