/**
 * Cuts a reply that is still coming in into sentences, and gives each to the voice as soon as it is whole.
 *
 * Invariant: the text that is left over is settled before anything is awaited. The next piece of the reply can come in
 * the meantime, and would else read the same sentence again.
 */
let ttsBuffer = '';
/** The run whose reply comes in now, and the one that the user talked over. Some engines give their runs no id. */
let current: string | null = null;
let hushed: string | null = null;

/** The whole sentences at the start of a text, and what is left. A line end closes a sentence too. */
export function takeSentences(text: string) {
    const sentences: string[] = [];
    let rest = text;
    for (let found; (found = rest.match(/^[\s\S]*?(?:[.!?]+["')\]*]*(?=\s)|\n)\s*/)); rest = rest.slice(found[0].length)) sentences.push(found[0].trim());
    return { sentences: sentences.filter(Boolean), rest };
}

/** Forgets the start of a sentence. Called on new requests or errors. */
export function resetTtsBuffer() {
    ttsBuffer = '';
    current = hushed = null;
}

/** The rest of the reply that comes in now is not read aloud. The agent goes on with it. */
export function hushReply() {
    ttsBuffer = '';
    hushed = current ?? hushed;
}

/** Takes the next piece of a reply. With isFinal, what is left is a sentence too. `speak` is for tests. */
export async function processTtsStreaming(content: string | null, isFinal = false, run: string | null = '', speak?: (sentence: string) => unknown) {
    const runId = run ?? '';
    if (runId === hushed) {
        if (isFinal) hushed = null;
        if (isFinal && current === runId) current = null;
        return;
    }
    if (current !== null && current !== runId) ttsBuffer = ''; // The start of a sentence of another reply.
    current = isFinal ? null : runId;
    const { sentences, rest } = takeSentences(ttsBuffer + (content || ''));
    ttsBuffer = isFinal ? '' : rest;
    if (isFinal && rest.trim()) sentences.push(rest.trim());
    if (!sentences.length) return;
    speak ??= (await import('./voice-mode.js')).queueVoiceResponse;
    for (const sentence of sentences) void speak(sentence);
}
