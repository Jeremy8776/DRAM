/**
 * Cuts a reply that is still coming in into sentences, and gives each to the voice as soon as it is whole.
 *
 * Invariant: the text that is left over is settled before anything is awaited. The next piece of the reply can come in
 * the meantime, and would else read the same sentence again.
 */
let ttsBuffer = '';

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
}

/** Takes the next piece of a reply. With isFinal, what is left is a sentence too. */
export async function processTtsStreaming(content: string | null, isFinal = false) {
    const { sentences, rest } = takeSentences(ttsBuffer + (content || ''));
    ttsBuffer = isFinal ? '' : rest;
    if (isFinal && rest.trim()) sentences.push(rest.trim());
    if (!sentences.length) return;
    const { queueVoiceResponse } = await import('./voice-mode.js');
    for (const sentence of sentences) void queueVoiceResponse(sentence);
}
