/**
 * DRAM IPC - Voice and Transcription Handlers
 */
import { app } from 'electron';
import { transcribe, warmSpeech, type Speech } from '../speech.js';
import { SpeechWorker } from '../speech-worker.js';

/**
 * Register voice-related IPC handlers
 * @param {Object} ipc - The IPC orchestrator
 * @param {Object} secureStorage - The secure storage instance
 * @param {Object} windowManager - The window manager instance
 * @param {Function} debugLog - Debug logging function
 * @param {Speech} speech - Never the agent of the chat: most agents cannot listen
 */
export function registerVoiceHandlers(ipc, secureStorage, windowManager, debugLog, speech: Speech) {
    const worker = new SpeechWorker({ log: debugLog });
    app.on('before-quit', () => worker.stop());

    // So that the first sentence does not wait for the model. `fast` says if words come quickly enough to show early.
    ipc.handle('util:warmSpeech', async (_event, options) => {
        const why = await warmSpeech(speech, worker, options);
        if (why) debugLog('[Voice] Each sentence starts the speech program, which is slow:', why);
        return { fast: why === null };
    });

    ipc.handle('util:transcribeAudio', async (_event, audio, options) => {
        try {
            return { success: true, transcript: await transcribe(speech, audio, options, worker) };
        } catch (err) {
            debugLog('[Voice] Could not transcribe:', err.message);
            return { success: false, error: err.message };
        }
    });
}




