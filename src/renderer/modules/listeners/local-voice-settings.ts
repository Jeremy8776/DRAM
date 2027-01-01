/**
 * Settings, Voice: gets the ten voices that DRAM brings itself, lets the user hear one, and removes them.
 *
 * Invariant: one button carries the download from start to end. What it does and what the text says always follow the
 * state that the main process reported last.
 */
import { DEFAULT_LOCAL_VOICE, LOCAL_VOICES, type LocalVoiceState } from '../../../shared/local-voices.js';
import { sizeText } from '../agent-text.js';
import { showConfirmDialog, showToast } from '../../components/dialog.js';

const SAMPLE = 'Done. All the tests pass. Shall I commit it?';

type Shown = { text: string; button: string; act: 'get' | 'stop' | 'remove' };

/** What to show for a state. */
export function showState({ state, received, total }: LocalVoiceState): Shown {
    if (state === 'ready') return { text: `All ten voices are on this computer (${sizeText(total)}).`, button: 'Remove', act: 'remove' };
    if (state === 'getting') return { text: `Downloading: ${Math.floor((received / total) * 100)}% of ${sizeText(total)}.`, button: 'Stop', act: 'stop' };
    return { text: `These voices need one download of ${sizeText(total)}, from Hugging Face. After that they work without the internet.`, button: 'Download', act: 'get' };
}

let now: LocalVoiceState | null = null;
/** The user stopped the download, so its end is not news. */
let wasStopped = false;
let sample: HTMLAudioElement | null = null;

function paint(state: LocalVoiceState) {
    now = state;
    const shown = showState(state);
    const text = document.getElementById('local-voice-text');
    const button = document.getElementById('btn-local-voice');
    const listen = document.getElementById('btn-local-voice-listen');
    if (text) text.textContent = shown.text;
    if (button) {
        button.textContent = shown.button;
        button.classList.toggle('primary', shown.act === 'get');
        button.classList.toggle('secondary', shown.act !== 'get');
    }
    listen?.classList.toggle('hidden', state.state !== 'ready');
}

async function act() {
    if (!now) return;
    const { act } = showState(now);
    if (act === 'stop') {
        wasStopped = true;
        return window.dram.localVoice.stop();
    }
    if (act === 'remove') {
        const sure = await showConfirmDialog({
            title: 'Remove the voices?', message: `This frees ${sizeText(now.total)}. You can download them again.`, confirmText: 'Remove', type: 'warning'
        });
        if (sure) await window.dram.localVoice.remove();
        return;
    }
    wasStopped = false;
    const { success, error } = await window.dram.localVoice.get();
    if (success) showToast({ message: 'The voices are ready.', type: 'success' });
    else if (!wasStopped) showToast({ message: error, type: 'error' });
}

async function listen() {
    sample?.pause();
    const voice = document.getElementById('setting-tts-voice-local')?.value || DEFAULT_LOCAL_VOICE;
    const { success, dataUri, error } = await window.dram.util.generateTTS(SAMPLE, { provider: LOCAL_VOICES, voice });
    if (!success) { showToast({ message: error, type: 'error' }); return; }
    sample?.pause(); // A second press while this one was made.
    sample = new Audio(dataUri);
    await sample.play();
}

const told = (work: () => Promise<unknown>) => () => work().catch((error) => showToast({ message: error.message, type: 'error' }));

export function setupLocalVoiceSettings(on) {
    window.dram.localVoice.onState(paint);
    window.dram.localVoice.state().then(paint).catch((error) => console.error('Local voices:', error));
    on(document.getElementById('btn-local-voice'), 'click', told(act));
    on(document.getElementById('btn-local-voice-listen'), 'click', told(listen));
    on(document.getElementById('setting-tts-voice-local'), 'change', told(async () => {
        await window.dram.storage.set('settings.ttsVoiceLocal', document.getElementById('setting-tts-voice-local').value);
        if (now?.state === 'ready') await listen();
    }));
}
