/**
 * DRAM IPC - The voices that DRAM brings itself: gets them, removes them and loads them.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, utilityProcess } from 'electron';
import { VoicePack } from '../local-voice/pack.js';
import { LocalSpeaker, type SpeakerProcess } from '../local-voice/speaker.js';

/** Gives the way to speak with them, for `util:generateTTS`. */
export function registerLocalVoiceHandlers(ipc, windowManager, debugLog) {
    const pack = new VoicePack({
        root: path.join(app.getPath('userData'), 'voices'),
        onChange: (state) => windowManager.sendToRenderer('localVoice:state', state)
    });
    const program = fileURLToPath(new URL('../local-voice/speaker-process.js', import.meta.url));
    const speaker = new LocalSpeaker(() => utilityProcess.fork(program, [], { serviceName: 'DRAM voice' }) as unknown as SpeakerProcess);
    app.on('before-quit', () => { pack.stop(); speaker.stop(); });
    const isHere = async () => (await pack.state()).state === 'ready';

    ipc.handle('localVoice:state', () => pack.state());
    ipc.handle('localVoice:get', async () => {
        try {
            await pack.get();
            return { success: true };
        } catch (error) {
            debugLog('[Voice] Could not get the voices:', error.message);
            return { success: false, error: error.message };
        }
    });
    ipc.handle('localVoice:stop', () => pack.stop());
    ipc.handle('localVoice:remove', async () => {
        speaker.stop(); // Windows does not delete files that are in use.
        await pack.remove();
    });
    // So that the first sentence does not wait for the model. Why it fails is said when something must be read.
    ipc.handle('localVoice:warm', async () => {
        if (await isHere()) await speaker.warm(pack.folder).catch((error) => debugLog('[Voice] Could not load the voices:', error.message));
    });

    return async (text: string, voice: string) => {
        if (!await isHere()) throw new Error('The voices of DRAM are not downloaded yet.');
        return speaker.speak(pack.folder, text, voice, app.getLocale());
    };
}
