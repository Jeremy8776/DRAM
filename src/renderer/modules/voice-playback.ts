/**
 * Reads replies aloud in voice mode, one sentence after the other.
 *
 * Invariant: a reply is never silent without a reason on screen. The voice that the user chose comes first. When it
 * cannot speak, the voice of this computer reads the reply, and the user is told why, once for each reason.
 * The sound of the next sentence is made while one plays, so that there is no gap between them.
 * A reply that was cut short says nothing more, also not with a sentence that was on its way here.
 */
import { DEFAULT_LOCAL_VOICE, LOCAL_VOICES } from '../../shared/local-voices.js';
import { sayWithComputer, stopComputerVoice } from './computer-voice.js';
import { stripMarkdownForTTS } from './voice-utils.js';
import { showToast } from '../components/dialog.js';

type VoicePlaybackParams = {
    isVoiceActive?: boolean;
    updateStatus?: (status: string) => void;
    /** DRAM does not start to speak while the user is in the middle of a sentence. */
    isUserSpeaking?: () => boolean;
    audioContext?: AudioContext;
    analyser?: AnalyserNode | null;
};

const DEFAULT_ELEVENLABS_VOICE = '21m00Tcm4TlvDq8ikWAM';

/** The sound of a sentence, or else why the chosen voice did not make it. Never rejects. */
type Made = Promise<{ dataUri?: string; why: string }>;

let queue: { text: string; made?: Made }[] = [];
let isPlayingAudio = false;
let isReading = false;
let currentAudioSource = null;
/** The sentence that sounds now, after the one before it, whose end the microphone may still hear. */
let saying = '';
let before = '';
/** The voice of this computer does not play through the window, so nothing can take it out of the microphone. */
let isDeaf = false;
/** Counts the times that the voice was cut short. */
let cuts = 0;
let stopSound: (() => void) | null = null;
const told = new Set<string>();

const stored = async (key: string, other: string) => await window.dram.storage.get(`settings.${key}`) || other;

/** Adds a sentence to what is read aloud. */
export async function queueVoiceResponse(text: string, params: VoicePlaybackParams = {}) {
    const mine = cuts;
    if (!text || !params.isVoiceActive || await window.dram.storage.get('settings.ttsEnabled') === false || mine !== cuts) return;
    const plain = stripMarkdownForTTS(text);
    if (!/[\p{L}\p{N}]/u.test(plain)) return;
    queue.push({ text: plain });
    if (isPlayingAudio) makeNext();
    if (!isReading) await readQueue(params);
}

async function readQueue({ updateStatus = () => { }, isUserSpeaking = () => false, audioContext, analyser }: VoicePlaybackParams) {
    isReading = true;
    try {
        while (queue.length) {
            while (isUserSpeaking()) await new Promise((resolve) => setTimeout(resolve, 100));
            const next = queue.shift();
            if (!next) break; // Voice mode was closed in the meantime.
            isPlayingAudio = true;
            updateStatus('Speaking...');
            await read(next.text, next.made ?? make(next.text), audioContext, analyser);
        }
    } finally {
        isReading = isPlayingAudio = false;
        before = '';
        updateStatus('');
    }
}

/** Starts on the sentence after the one that plays. Only that one: the user may stop the reply, and a service costs money. */
function makeNext() {
    const next = queue[0];
    if (next) next.made ??= make(next.text);
}

async function make(text: string): Made {
    try {
        const provider = await stored('ttsProvider', 'edge');
        if (provider === 'computer') return { why: '' };
        const { success, dataUri, error } = await window.dram.util.generateTTS(text, { provider, voice: await voiceOf(provider) });
        return success && dataUri ? { dataUri, why: '' } : { why: error || 'The chosen voice could not speak.' };
    } catch (error) {
        return { why: error.message };
    }
}

async function read(text: string, made: Made, audioContext?: AudioContext, analyser?: AnalyserNode | null) {
    let { dataUri, why } = await made;
    if (!isPlayingAudio) return; // Voice mode was closed in the meantime.
    makeNext();
    if (dataUri) {
        try {
            saying = text;
            return await playSound(dataUri, audioContext, analyser);
        } catch (error) {
            why = error.message;
        } finally {
            [before, saying] = [text, ''];
        }
        if (!isPlayingAudio) return;
    }
    try {
        isDeaf = true;
        await sayWithComputer(text, () => {
            if (why) tell(`${why} This computer's voice reads the replies. You can choose a voice in Settings, Voice.`, 'info');
        });
    } catch (error) {
        tell(`This reply cannot be read aloud. ${why} ${error.message}`, 'error');
    } finally {
        isDeaf = false;
    }
}

function tell(message: string, type: string) {
    if (told.has(message)) return;
    told.add(message);
    showToast({ message, type });
}

async function voiceOf(provider: string) {
    if (provider === LOCAL_VOICES) return stored('ttsVoiceLocal', DEFAULT_LOCAL_VOICE);
    if (provider === 'openai') return stored('ttsVoiceOpenAI', 'nova');
    if (provider !== 'elevenlabs') return stored('ttsVoiceEdge', 'en-US-AriaNeural');
    const voice = await stored('ttsVoiceElevenlabs', DEFAULT_ELEVENLABS_VOICE);
    return voice === 'custom' ? stored('ttsVoiceElevenlabsCustom', DEFAULT_ELEVENLABS_VOICE) : voice;
}

/** Loads the chosen voice before the first reply, where that takes time. */
export async function warmVoice() {
    if (await stored('ttsProvider', 'edge') === LOCAL_VOICES && await window.dram.storage.get('settings.ttsEnabled') !== false) await window.dram.localVoice.warm();
}

/** Plays the sound through the waveform and settles at its end. */
async function playSound(dataUri: string, audioContext?: AudioContext, analyser?: AnalyserNode | null) {
    if (audioContext?.state === 'suspended') await audioContext.resume();
    const audio = new Audio(dataUri);
    if (audioContext && analyser) {
        try {
            currentAudioSource = audioContext.createMediaElementSource(audio);
            currentAudioSource.connect(analyser);
            currentAudioSource.connect(audioContext.destination);
        } catch (error) {
            console.warn('Audio routing setup failed, playing directly:', error.message);
        }
    }
    try {
        await new Promise<void>((resolve, reject) => {
            stopSound = () => { audio.pause(); resolve(); };
            audio.onended = () => resolve();
            audio.onerror = () => reject(new Error('The sound of the chosen voice could not be played.'));
            audio.play().catch(reject);
        });
    } finally {
        stopSound = null;
        currentAudioSource?.disconnect();
        currentAudioSource = null;
    }
}

export function getPlaybackState() {
    return { isPlayingAudio, currentAudioSource, isDeaf, saying: saying && `${before} ${saying}`.trim() };
}

/** Stops the voice and forgets what it had still to read. */
export function resetPlayback() {
    queue = [];
    cuts++;
    isPlayingAudio = false;
    stopSound?.();
    stopComputerVoice();
}
