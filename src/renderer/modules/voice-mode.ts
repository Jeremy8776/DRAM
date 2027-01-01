
import { elements } from './elements.js';
import { createWaveform } from './voice-waveform.js';
import { resetToastState } from './voice-toast.js';
import { queueVoiceResponse as queueVoiceResponseImported, resetPlayback, getPlaybackState, warmVoice } from './voice-playback.js';
import { captureVoice } from './voice-capture.js';
import { VoiceListener } from './voice-listener.js';
import { sendSpoken, speechChoice, wordsIn } from './voice-send.js';
import { TalkOver } from './talk-over.js';
import { hushReply } from './tts-handler.js';
import { showToast } from '../components/dialog.js';
import {
    setVoiceStatus,
    setVoiceTranscript,
    disconnectWaveform,
    openVoiceFullscreenUi,
    closeVoiceFullscreenUi,
    showVoiceThinkingUi,
    hideVoiceThinkingUi,
    minimizeVoiceModeUi,
    restoreVoiceModeUi,
    isVoiceModeMinimizedUi
} from './voice-ui.js';

const LISTENING = 'Listening (Auto-send on pause)';

let audioContext = null;
let analyser = null;
let microphone = null;
let highPassFilter = null;
export let isVoiceActive = false;
let animationId = null;
let activeStream = null;
let stopCapture: (() => void) | null = null;
let listener: VoiceListener | null = null;
/** Whether words come quickly enough to start on them early and to show them while the user speaks. */
let isFast = false;
let inlineWaveform = null;
let toastWaveform = null;
let overlayWaveform = null;
let isFullscreen = false;

export function openVoiceFullscreen() {
    isFullscreen = openVoiceFullscreenUi(isVoiceActive, isFullscreen);
}

function closeVoiceFullscreen() {
    isFullscreen = closeVoiceFullscreenUi(isFullscreen);
}

export function initVoiceMode() {
    if (!elements.btnVoiceToggle) return;

    elements.btnVoiceToggle.addEventListener('click', toggleVoiceMode);
    if (elements.btnVoiceContinuous) {
        elements.btnVoiceContinuous.style.display = 'none';
    }
    if (elements.btnVoiceCancel) {
        elements.btnVoiceCancel.addEventListener('click', deactivateVoiceMode);
    }

    if (elements.btnVoiceOverlayClose) {
        elements.btnVoiceOverlayClose.addEventListener('click', closeVoiceFullscreen);
    }

    if (elements.voiceWaveformInline) {
        elements.voiceWaveformInline.addEventListener('click', openVoiceFullscreen);
    }

    console.log('Voice Mode: Continuous mode is always enabled');
}

async function toggleVoiceMode() {
    if (isVoiceActive) deactivateVoiceMode(); else await activateVoiceMode();
}

/** The user says that the sentence is over, without waiting for the pause. */
export function stopAndSend() {
    listener?.send();
}

/** Back from a sentence to what voice mode was doing. */
function showWaiting() {
    setVoiceTranscript('');
    if (isVoiceActive) setVoiceStatus(getPlaybackState().isPlayingAudio ? 'Speaking...' : LISTENING);
}

function makeListener() {
    const talkOver = new TalkOver(() => { resetPlayback(); hushReply(); });
    const made = new VoiceListener({
        decode: wordsIn,
        isFast: () => isFast,
        onDraft: (text, said) => {
            const whose = talkOver.draft(text, said);
            if (whose === 'user') setVoiceTranscript(text);
            else if (whose === 'echo') made.reset();
        },
        onWork: () => { if (!getPlaybackState().isPlayingAudio) setVoiceStatus('Transcribing...'); },
        onWords: (text, asked, said) => {
            const isUsers = talkOver.finished(text, said, asked);
            showWaiting();
            // Noise that held no words is not news, unless the user pressed send.
            if (!text && asked) showToast({ message: 'No words were heard. Nothing was sent.', type: 'info' });
            if (!isUsers) return;
            showVoiceThinking();
            sendSpoken(text).catch((error) => fail('Your words could not be sent', error));
        },
        onError: (error) => {
            talkOver.forget();
            showWaiting();
            fail('Your voice could not be turned into words', error);
        }
    });
    return made;
}

function fail(what: string, error: Error) {
    console.error(`Voice Mode: ${what}:`, error);
    hideVoiceThinking();
    showToast({ message: `${what}: ${error?.message || error} Nothing was sent.`, type: 'error' });
}

/** Loads the speech model. The user can speak meanwhile: a sentence waits for it. */
async function warm() {
    isFast = false;
    const warmed = await window.dram.util.warmSpeech(await speechChoice()).catch(() => null);
    isFast = Boolean(warmed?.fast);
}

async function activateVoiceMode() {
    const deviceId = await window.dram.storage.get('settings.audioInputDeviceId');
    try {
        activeStream = await navigator.mediaDevices.getUserMedia({
            audio: {
                deviceId: deviceId ? { exact: deviceId } : undefined,
                noiseSuppression: true,
                echoCancellation: true,
                autoGainControl: true
            }
        });
    } catch (err) {
        console.error('Voice Mode: Failed to access microphone', err);
        showToast({ message: `DRAM cannot use the microphone: ${err.message}. Check the microphone in Settings and in your system's privacy settings.`, type: 'error' });
        return;
    }
    try {
        isVoiceActive = true;
        document.body.classList.add('voice-active');
        if (elements.messageInput) elements.messageInput.classList.add('hidden');
        if (elements.voiceInlineUi) elements.voiceInlineUi.classList.remove('hidden');
        setVoiceStatus(LISTENING);
        setVoiceTranscript('');
        if (elements.btnVoiceToggle) elements.btnVoiceToggle.classList.add('hidden');
        if (elements.btnVoiceCancel) elements.btnVoiceCancel.classList.remove('hidden');

        void warm();
        warmVoice().catch((error) => console.warn('Voice Mode: the voice is not loaded yet:', error.message));
        const heard = listener = makeListener();
        const stop = await captureVoice(activeStream, (samples) => {
            const { isDeaf, saying } = getPlaybackState();
            if (isDeaf) heard.reset(); else heard.hear(samples, saying);
        });
        if (listener !== heard) { stop(); return; } // Closed in the meantime.
        stopCapture = stop;

        audioContext ||= new AudioContext();
        if (audioContext.state === 'suspended') await audioContext.resume();
        if (listener !== heard) return;
        analyser = audioContext.createAnalyser();
        analyser.fftSize = 64;
        highPassFilter = audioContext.createBiquadFilter();
        highPassFilter.type = 'highpass';
        highPassFilter.frequency.value = 85;
        highPassFilter.Q.value = 0.7;
        microphone = audioContext.createMediaStreamSource(activeStream);
        microphone.connect(highPassFilter);
        highPassFilter.connect(analyser);
        startWaveformAnimation();
        console.log('Voice Mode: Activated');
    } catch (err) {
        deactivateVoiceMode();
        fail('Voice mode could not start', err);
    }
}

function deactivateVoiceMode() {
    isVoiceActive = false;
    document.body.classList.remove('voice-active');
    if (elements.voiceInlineUi) elements.voiceInlineUi.classList.add('hidden');
    if (elements.messageInput) elements.messageInput.classList.remove('hidden');
    resetToastState();

    if (elements.voiceOverlay) {
        elements.voiceOverlay.classList.add('hidden');
        elements.voiceOverlay.classList.remove('fullscreen');
    }
    isFullscreen = false;
    if (elements.btnVoiceToggle) elements.btnVoiceToggle.classList.remove('hidden');
    if (elements.btnVoiceCancel) elements.btnVoiceCancel.classList.add('hidden');

    if (animationId) {
        cancelAnimationFrame(animationId);
        animationId = null;
    }

    disconnectWaveform(inlineWaveform);
    disconnectWaveform(toastWaveform);
    disconnectWaveform(overlayWaveform);
    inlineWaveform = null;
    toastWaveform = null;
    overlayWaveform = null;

    if (microphone) {
        microphone.disconnect();
        microphone = null;
    }

    if (highPassFilter) {
        highPassFilter.disconnect();
        highPassFilter = null;
    }

    stopCapture?.();
    stopCapture = null;
    listener = null;
    if (activeStream) {
        activeStream.getTracks().forEach(track => track.stop());
        activeStream = null;
    }

    resetPlayback();

    console.log('Voice Mode: Deactivated');
}

function startWaveformAnimation() {
    const inlineCanvas = elements.voiceWaveformInline;
    if (!inlineCanvas) return;

    if (!inlineWaveform) {
        inlineWaveform = createWaveform(inlineCanvas, audioContext, analyser);
    }
    if (!inlineWaveform) return;

    const ensureToastWaveform = () => {
        if (toastWaveform) return;
        const toastCanvas = document.getElementById('voice-toast-waveform');
        if (toastCanvas) toastWaveform = createWaveform(toastCanvas, audioContext, analyser);
    };

    const ensureOverlayWaveform = () => {
        if (overlayWaveform || !elements.voiceWaveform) return;
        overlayWaveform = createWaveform(elements.voiceWaveform, audioContext, analyser);
    };

    function draw() {
        const playback = getPlaybackState();
        const isPlaying = playback.isPlayingAudio;
        const currentSource = playback.currentAudioSource;

        if (!isVoiceActive && !currentSource) {
            disconnectWaveform(inlineWaveform);
            disconnectWaveform(toastWaveform);
            disconnectWaveform(overlayWaveform);
            inlineWaveform = null;
            toastWaveform = null;
            overlayWaveform = null;
            return;
        }
        animationId = requestAnimationFrame(draw);

        inlineWaveform.update(isVoiceActive, isPlaying, currentSource);

        ensureToastWaveform();
        ensureOverlayWaveform();

        const toast = document.getElementById('voice-toast');
        const toastVisible = toast?.classList.contains('visible');
        if (toastVisible && toastWaveform) {
            toastWaveform.update(isVoiceActive, isPlaying, currentSource);
        }

        if (elements.voiceOverlay && !elements.voiceOverlay.classList.contains('hidden') && overlayWaveform) {
            overlayWaveform.update(isVoiceActive, isPlaying, currentSource);
        }
    }

    draw();
}

export async function queueVoiceResponse(text: string) {
    await queueVoiceResponseImported(text, {
        isVoiceActive,
        audioContext,
        analyser,
        isUserSpeaking: () => Boolean(listener?.isBusy),
        updateStatus: (status) => { if (isVoiceActive) setVoiceStatus(status || LISTENING); }
    });
}

export function showVoiceThinking() {
    showVoiceThinkingUi(isVoiceActive);
}

export function hideVoiceThinking() {
    hideVoiceThinkingUi();
}

export function minimizeVoiceMode() {
    minimizeVoiceModeUi(isVoiceActive, deactivateVoiceMode, openVoiceFullscreen);
}

export function restoreVoiceMode() {
    restoreVoiceModeUi();
}

export function isVoiceModeMinimized() {
    return isVoiceModeMinimizedUi();
}
