/**
 * DRAM Voice Mode - Audio & Text Utilities
 * Extracted to maintain modularity and adhere to the 500-line rule.
 */
import { RATE } from './speech-end.js';

/**
 * Strip markdown formatting for TTS (so we don't say "asterisk asterisk")
 */
export function stripMarkdownForTTS(text) {
    if (!text) return '';
    return text
        // Remove bold/italic markers
        .replace(/\*\*\*(.+?)\*\*\*/g, '$1')  // ***bold italic***
        .replace(/\*\*(.+?)\*\*/g, '$1')       // **bold**
        .replace(/\*(.+?)\*/g, '$1')           // *italic*
        .replace(/___(.+?)___/g, '$1')         // ___bold italic___
        .replace(/__(.+?)__/g, '$1')           // __bold__
        .replace(/_(.+?)_/g, '$1')             // _italic_
        // Remove headers
        .replace(/^#{1,6}\s+/gm, '')           // # Header
        // Remove code blocks
        .replace(/(`{3,})[\s\S]*?\1/g, 'code block')
        .replace(/`([^`]+)`/g, '$1')           // `inline code`
        // Remove links but keep text
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')  // [text](url)
        // Remove images
        .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1 image')
        // Remove blockquotes
        .replace(/^>\s+/gm, '')
        // Remove horizontal rules
        .replace(/^[-*_]{3,}$/gm, '')
        // Remove bullet points but keep text
        .replace(/^[\s]*[-*+]\s+/gm, '')
        // Remove numbered lists but keep text
        .replace(/^[\s]*\d+\.\s+/gm, '')
        // Clean up extra whitespace
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

/** One channel of samples as a 16 bit WAV file in base64. */
export function wavBase64(samples: Float32Array, rate = RATE) {
    const bytes = new Uint8Array(44 + samples.length * 2);
    const view = new DataView(bytes.buffer);
    const text = (offset: number, value: string) => [...value].forEach((letter, index) => view.setUint8(offset + index, letter.charCodeAt(0)));
    text(0, 'RIFF');
    view.setUint32(4, 36 + samples.length * 2, true);
    text(8, 'WAVEfmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); // PCM
    view.setUint16(22, 1, true); // one channel
    view.setUint32(24, rate, true);
    view.setUint32(28, rate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    text(36, 'data');
    view.setUint32(40, samples.length * 2, true);
    samples.forEach((sample, index) => view.setInt16(44 + index * 2, Math.max(-1, Math.min(1, sample)) * 0x7FFF, true));
    let binary = '';
    // In parts, because a call takes only so many arguments.
    for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
    return btoa(binary);
}
