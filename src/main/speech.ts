/**
 * Speech to words. It works on this computer or with a speech service.
 *
 * Invariant: this is DRAM's own work and never the agent's, because most agents cannot listen.
 */
export interface Speech {
    loadConfig(): any;
    transcribeAudio(audio: Buffer, options: any, variables?: Record<string, string>): Promise<string>;
}

const words = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

/** One recording as words. The choices that come with it win over the ones in the config file. */
export async function transcribe(speech: Speech, audio: unknown, options: any) {
    if (!words(audio)) throw new Error('The recording is empty.');
    const asked = Number(options?.timeoutMs);
    const timeoutMs = Number.isFinite(asked) ? Math.max(2000, Math.min(120_000, asked)) : 120_000;
    const config = speech.loadConfig();
    const chosen = {
        provider: words(options?.provider).toLowerCase(), model: words(options?.model), inputMimeType: words(options?.mimeType).toLowerCase()
    };
    const settings = { ...config?.agents?.defaults?.voice?.stt, ...Object.fromEntries(Object.entries(chosen).filter(([, value]) => value)) };
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`No words after ${timeoutMs / 1000} seconds.`)), timeoutMs);
    });
    try {
        return words(await Promise.race([speech.transcribeAudio(Buffer.from(words(audio), 'base64'), settings, config?.env?.vars), late]));
    } finally {
        clearTimeout(timer);
    }
}
