/**
 * DRAM IPC - TTS Handlers
 */
import fsPromises from 'fs/promises';
import { validateString } from '../ipc-validation.js';
import { LOCAL_VOICES } from '../../shared/local-voices.js';
import { isSpeechService, speakWithService } from '../spoken.js';

export function registerTtsHandlers(ipc, internalRequest, secureStorage, speakLocally: (text: string, voice: string) => Promise<Buffer>) {
    /**
     * Generate TTS for text
     * Returns audio as data URI for security and simplicity.
     * Without success, the window reads the text with the voice of this computer.
     */
    ipc.handle('util:generateTTS', async (_event, text, options) => {
        try {
            validateString(text, 100000);
            if (options?.provider === LOCAL_VOICES) {
                const sound = await speakLocally(text, String(options.voice || ''));
                return { success: true, dataUri: `data:audio/wav;base64,${sound.toString('base64')}`, provider: LOCAL_VOICES };
            }
            if (isSpeechService(options?.provider)) {
                const sound = await speakWithService(options.provider, text, String(options.voice || ''), (key) => secureStorage.get(key));
                return { success: true, dataUri: `data:audio/mpeg;base64,${sound.toString('base64')}`, provider: options.provider };
            }

            const params: any = { text };
            if (options && typeof options === 'object') {
                if (options.voice) params.voice = options.voice;
                if (options.provider) params.provider = options.provider;
            }

            const response = await internalRequest('tts.convert', params);

            if (response.ok && response.data?.audioPath) {
                const audioPath = response.data.audioPath;
                const buffer = await fsPromises.readFile(audioPath);
                const base64 = buffer.toString('base64');
                const mimeType = audioPath.endsWith('.mp3') ? 'audio/mpeg' :
                    audioPath.endsWith('.wav') ? 'audio/wav' :
                        'audio/webm';

                return {
                    success: true,
                    dataUri: `data:${mimeType};base64,${base64}`,
                    provider: response.data.provider
                };
            }

            // The one voice that is made by the engine and not by DRAM.
            return { success: false, error: 'The Microsoft Edge voice does not work with this agent.' };
        } catch (err) {
            console.error('util:generateTTS error:', err);
            return { success: false, error: err.message };
        }
    });

    /**
     * Set TTS provider (updates prefs file)
     */
    ipc.handle('util:setTtsProvider', async (_event, provider) => {
        try {
            validateString(provider, 20);
            const response = await internalRequest('tts.setProvider', { provider });
            return { success: response.ok, provider, error: response.error?.message };
        } catch (err) {
            console.error('util:setTtsProvider error:', err);
            return { success: false, error: err.message };
        }
    });
}
