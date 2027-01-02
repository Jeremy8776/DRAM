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

/** A line for the user's memory is a row with a button, and not something that the agent says. */
const MEMORY_LINE = /^\s*(?:[-*]\s+)?\[memory\][^\n]*(\n\s*)?/i;
/** So is a skill: a code block with the word "skill", up to its end. */
const SKILL_START = /^\s*(`{3,})\s*skill[^\S\n]*\n/i;
const SENTENCE = /^[\s\S]*?(?:[.!?]+["')\]*]*(?=\s)|\n)\s*/;

/** How much at the start of a text is not read aloud: null when it is read, and 0 when its end is not there yet. */
function lengthOfSilent(text: string): number | null {
    const line = MEMORY_LINE.exec(text);
    if (line) return line[1] ? line[0].length : 0;
    const start = SKILL_START.exec(text);
    if (!start) return null;
    const end = new RegExp(`\\n\\s{0,3}${start[1]}\`*[^\\S\\n]*(\\n\\s*|$)`).exec(text.slice(start[0].length - 1));
    return end ? start[0].length - 1 + end.index + end[0].length : 0;
}

/** The whole sentences at the start of a text, and what is left. A line end closes a sentence too. */
export function takeSentences(text: string) {
    const sentences: string[] = [];
    let rest = text;
    for (;;) {
        // Until its end is there, such a line or block waits as a whole.
        const silent = lengthOfSilent(rest);
        if (silent === 0) break;
        const found = silent === null ? SENTENCE.exec(rest)?.[0] : '';
        if (found === undefined) break;
        if (found) sentences.push(found.trim());
        rest = rest.slice(silent ?? found.length);
    }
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
    if (isFinal && rest.trim() && lengthOfSilent(rest) === null) sentences.push(rest.trim());
    if (!sentences.length) return;
    speak ??= (await import('./voice-mode.js')).queueVoiceResponse;
    for (const sentence of sentences) void speak(sentence);
}
