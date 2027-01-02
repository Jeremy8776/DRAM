/** Speech with a voice of this computer: no key, no network, and the same with every agent. */

/** A voice in the user's language, the system's own choice first. Only voices that keep the text on this computer. */
export function pickVoice(voices: SpeechSynthesisVoice[], language: string) {
    const local = voices.filter((voice) => voice.localService);
    const fits = (wanted: string) => {
        const same = local.filter((voice) => voice.lang.replace('_', '-').toLowerCase().startsWith(wanted));
        return same.find((voice) => voice.default) || same[0];
    };
    const wanted = language.toLowerCase();
    return fits(wanted) || fits(wanted.split('-')[0]) || local.find((voice) => voice.default) || local[0] || null;
}

/** The list is empty until the system has given it, and stays empty where there are no voices. */
async function voices() {
    const have = speechSynthesis.getVoices();
    if (have.length) return have;
    await new Promise<void>((resolve) => {
        speechSynthesis.addEventListener('voiceschanged', () => resolve(), { once: true });
        setTimeout(resolve, 1000);
    });
    return speechSynthesis.getVoices();
}

/** Reads the text and settles at its end. Rejects when this computer cannot speak. */
export async function sayWithComputer(text: string, onStart = () => { }) {
    const voice = pickVoice(await voices(), navigator.language);
    if (!voice) throw new Error('This computer has no voice.');
    await new Promise<void>((resolve, reject) => {
        const spoken = new SpeechSynthesisUtterance(text);
        spoken.voice = voice;
        spoken.lang = voice.lang;
        spoken.onstart = onStart;
        spoken.onend = () => resolve();
        spoken.onerror = ({ error }) => (error === 'canceled' || error === 'interrupted' ? resolve() : reject(new Error(`The voice of this computer failed: ${error}.`)));
        speechSynthesis.speak(spoken);
    });
}

export const stopComputerVoice = () => speechSynthesis.cancel();
