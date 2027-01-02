/**
 * Words to speech with a speech service, and the user's own key for it. This is DRAM's own work and never the agent's.
 * The voice of this computer needs no service: the window speaks with it, in voice-playback.ts.
 */
type Service = { name: string; key: string; request(text: string, voice: string, key: string): [url: string, headers: Record<string, string>, body: object] };

const SERVICES: Record<string, Service> = {
    openai: {
        name: 'OpenAI', key: 'settings.apiKeyOpenAI',
        request: (input, voice, key) => ['https://api.openai.com/v1/audio/speech', { Authorization: `Bearer ${key}` }, { model: 'gpt-4o-mini-tts', input, voice: voice || 'nova', response_format: 'mp3' }]
    },
    elevenlabs: {
        name: 'ElevenLabs', key: 'settings.apiKeyElevenLabs',
        request: (text, voice, key) => [`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=mp3_44100_128`, { 'xi-api-key': key }, { text, model_id: 'eleven_multilingual_v2' }]
    }
};

const TIMEOUT_MS = 20_000;

export const isSpeechService = (provider: unknown) => Object.hasOwn(SERVICES, String(provider));

/** The text as an MP3. Rejects with a reason that a user can act on. */
export async function speakWithService(provider: string, text: string, voice: string, keyOf: (name: string) => Promise<unknown>, send: typeof fetch = fetch): Promise<Buffer> {
    const service = SERVICES[provider];
    const key = String(await keyOf(service.key) || '').trim();
    if (!key) throw new Error(`There is no ${service.name} key in Settings.`);
    const [url, headers, body] = service.request(text, voice, key);
    const response = await send(url, {
        method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS)
    });
    if (!response.ok) throw new Error(`${service.name} refused to speak (${response.status}).`);
    return Buffer.from(await response.arrayBuffer());
}
