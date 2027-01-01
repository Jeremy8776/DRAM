/**
 * Reads replies aloud in voice mode, one sentence after the other.
 *
 * Invariant: a reply is never silent without a reason on screen. The voice that the user chose comes first. When it
 * cannot speak, the voice of this computer reads the reply, and the user is told why, once for each reason.
 */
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

let queue: string[] = [];
let isPlayingAudio = false;
let isReading = false;
let currentAudioSource = null;
let stopSound: (() => void) | null = null;
const told = new Set<string>();

const stored = async (key: string, other: string) => await window.dram.storage.get(`settings.${key}`) || other;

/** Adds a sentence to what is read aloud. */
export async function queueVoiceResponse(text: string, params: VoicePlaybackParams = {}) {
    if (!text || !params.isVoiceActive || await window.dram.storage.get('settings.ttsEnabled') === false) return;
    queue.push(text);
    if (!isReading) await readQueue(params);
}

async function readQueue({ updateStatus = () => { }, isUserSpeaking = () => false, audioContext, analyser }: VoicePlaybackParams) {
    isReading = true;
    try {
        while (queue.length) {
            while (isUserSpeaking()) await new Promise((resolve) => setTimeout(resolve, 100));
            const text = stripMarkdownForTTS(queue.shift() || '');
            if (!/[\p{L}\p{N}]/u.test(text)) continue;
            isPlayingAudio = true;
            updateStatus('Speaking...');
            await read(text, audioContext, analyser);
        }
    } finally {
        isReading = isPlayingAudio = false;
        updateStatus('');
    }
}

async function read(text: string, audioContext?: AudioContext, analyser?: AnalyserNode | null) {
    const provider = await stored('ttsProvider', 'edge');
    let why = '';
    if (provider !== 'computer') {
        try {
            const result = await window.dram.util.generateTTS(text, { provider, voice: await voiceOf(provider) });
            if (!isPlayingAudio) return; // Voice mode was closed in the meantime.
            if (result.success && result.dataUri) return await playSound(result.dataUri, audioContext, analyser);
            why = result.error || 'The chosen voice could not speak.';
        } catch (error) {
            why = error.message;
        }
        if (!isPlayingAudio) return;
    }
    try {
        await sayWithComputer(text, () => {
            if (why) tell(`${why} This computer's voice reads the replies. You can choose a voice in Settings, Voice.`, 'info');
        });
    } catch (error) {
        tell(`This reply cannot be read aloud. ${why} ${error.message}`, 'error');
    }
}

function tell(message: string, type: string) {
    if (told.has(message)) return;
    told.add(message);
    showToast({ message, type });
}

async function voiceOf(provider: string) {
    if (provider === 'openai') return stored('ttsVoiceOpenAI', 'nova');
    if (provider !== 'elevenlabs') return stored('ttsVoiceEdge', 'en-US-AriaNeural');
    const voice = await stored('ttsVoiceElevenlabs', DEFAULT_ELEVENLABS_VOICE);
    return voice === 'custom' ? stored('ttsVoiceElevenlabsCustom', DEFAULT_ELEVENLABS_VOICE) : voice;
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
    return { isPlayingAudio, currentAudioSource };
}

export function resetPlayback() {
    queue = [];
    isPlayingAudio = false;
    stopSound?.();
    stopComputerVoice();
}
