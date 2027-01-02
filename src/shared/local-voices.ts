/** The ten voices that DRAM brings itself. They speak on this computer, with every agent, without a key. */

/** What `settings.ttsProvider` holds for these voices. */
export const LOCAL_VOICES = 'local';

/** The providers that DRAM speaks with by itself. An engine does not know them, and must not be told of them. */
export const OWN_PROVIDERS = [LOCAL_VOICES, 'computer'];

export const DEFAULT_LOCAL_VOICE = '0';

/** The model knows a voice by its number only. The pitch was measured: the first five are higher, the rest lower. */
export const localVoices = Array.from({ length: 10 }, (_, id) => ({ id: String(id), name: `Voice ${id + 1}, ${id < 5 ? 'higher' : 'lower'}` }));

export interface LocalVoiceState {
    state: 'absent' | 'getting' | 'ready';
    received: number;
    /** Size of the whole download in bytes. */
    total: number;
}
