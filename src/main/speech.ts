/**
 * Speech to words. It works on this computer or with a speech service.
 *
 * Invariant: this is DRAM's own work and never the agent's, because most agents cannot listen.
 */
import type { SpeechWorker } from './speech-worker.js';

export interface Speech {
    loadConfig(): any;
    transcribeAudio(audio: Buffer, options: any, variables?: Record<string, string>): Promise<string>;
}

type Worker = Pick<SpeechWorker, 'warm' | 'words'>;

const LOCAL = 'local';
const LOCAL_MODEL = 'base';
const words = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

/** The choices that come with a request win over the ones in the config file. */
function settingsOf(config: any, options: any) {
    const chosen = {
        provider: words(options?.provider).toLowerCase(), model: words(options?.model), inputMimeType: words(options?.mimeType).toLowerCase()
    };
    return { ...config?.agents?.defaults?.voice?.stt, ...Object.fromEntries(Object.entries(chosen).filter(([, value]) => value)) };
}

const isLocal = (settings: any) => (settings.provider || LOCAL) === LOCAL;

/** Loads the local model before the first sentence. Null when words will come fast, else why they will not. */
export async function warmSpeech(speech: Speech, worker: Worker, options: any): Promise<string | null> {
    try {
        const settings = settingsOf(speech.loadConfig(), options);
        if (!isLocal(settings)) return 'A speech service is selected.';
        await worker.warm(settings.model || LOCAL_MODEL);
        return null;
    } catch (error) {
        return error.message;
    }
}

/**
 * One recording as words. `options.draft` asks for a quick guess to look at, which is empty when none can be had cheaply:
 * a draft never starts a program for itself and never costs money.
 */
export async function transcribe(speech: Speech, audio: unknown, options: any, worker?: Worker) {
    if (!words(audio)) throw new Error('The recording is empty.');
    const asked = Number(options?.timeoutMs);
    const timeoutMs = Number.isFinite(asked) ? Math.max(2000, Math.min(120_000, asked)) : 120_000;
    const config = speech.loadConfig();
    const settings = settingsOf(config, options);
    const draft = Boolean(options?.draft);
    const sound = Buffer.from(words(audio), 'base64');

    const hear = async () => {
        if (worker && isLocal(settings)) {
            try {
                return await worker.words(sound, settings.model || LOCAL_MODEL, { draft, timeoutMs });
            } catch { /* The program that starts for each sentence is slower, but it says what is wrong. */ }
        }
        return draft ? '' : speech.transcribeAudio(sound, settings, config?.env?.vars);
    };
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`No words after ${timeoutMs / 1000} seconds.`)), timeoutMs);
    });
    try {
        return words(await Promise.race([hear(), late]));
    } finally {
        clearTimeout(timer);
    }
}
