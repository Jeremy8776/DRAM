/** The models that the engine for new chats lists, or a short list when it does not say. */
import { providerOf } from '../../shared/model-id.js';
import { backendRegistry } from '../engine/backends/backend-registry.js';

const FALLBACK_MODELS = [
    { id: 'claude-3-7-sonnet-latest', name: 'Claude 3.7 Sonnet', provider: 'anthropic' },
    { id: 'claude-3-5-sonnet-20241022', name: 'Claude 3.5 Sonnet', provider: 'anthropic' },
    { id: 'claude-3-5-haiku-latest', name: 'Claude 3.5 Haiku', provider: 'anthropic' },
    { id: 'gpt-4o', name: 'GPT-4o', provider: 'openai' },
    { id: 'gpt-4o-mini', name: 'GPT-4o Mini', provider: 'openai' },
    { id: 'gemini-1.5-flash-latest', name: 'Gemini 1.5 Flash', provider: 'google' },
    { id: 'llama-3.1-8b-instant', name: 'Llama 3.1 8B', provider: 'groq' },
    { id: 'ollama/llama3:latest', name: 'Local llama3:latest', provider: 'ollama' }
];

const MODEL_CACHE_TTL_MS = 5 * 60 * 1000;

/** Each engine has its own models. */
const cache = new Map<string, { models: any[]; at: number }>();

const normalizeGatewayModels = (rawModels) => {
    if (!Array.isArray(rawModels)) return [];

    return rawModels
        .map((entry) => {
            if (!entry || typeof entry !== 'object') return null;
            const provider = entry.provider
                || (entry.local === true ? 'ollama' : providerOf(entry.id || entry.model || entry.key || ''));
            const rawId = entry.id || entry.model || entry.key || entry.name;
            if (!rawId || typeof rawId !== 'string') return null;
            const id = rawId.includes('/') || !provider
                ? rawId
                : `${provider}/${rawId}`;

            const defaultName = id.includes('/') ? id.split('/')[1] : id;

            const capabilities = (entry.capabilities && typeof entry.capabilities === 'object')
                ? entry.capabilities
                : null;

            return {
                id,
                name: entry.name || entry.label || defaultName,
                provider: provider || 'unknown',
                // Preserve common multimodal capability hints for renderer-side gating.
                supportsImages: entry.supportsImages ?? entry.supportsImageInput ?? capabilities?.supportsImages ?? capabilities?.supportsImageInput ?? null,
                supportsVision: entry.supportsVision ?? entry.vision ?? capabilities?.supportsVision ?? capabilities?.vision ?? null,
                supportsMultimodal: entry.supportsMultimodal ?? entry.multimodal ?? capabilities?.supportsMultimodal ?? capabilities?.multimodal ?? null,
                modalities: entry.modalities ?? capabilities?.modalities ?? null,
                input_modalities: entry.input_modalities ?? entry.inputModalities ?? capabilities?.input_modalities ?? capabilities?.inputModalities ?? null,
                output_modalities: entry.output_modalities ?? entry.outputModalities ?? capabilities?.output_modalities ?? capabilities?.outputModalities ?? null,
                capabilities
            };
        })
        .filter(Boolean);
};

function normalizeModelRequestOptions(options) {
    if (!options || typeof options !== 'object') return { force: false };
    return { force: options.force === true };
}

/** `getEngineId` names the engine for new chats, which is the one that answers `internalRequest`. */
export function registerModelHandlers(ipc, internalRequest, getEngineId: () => string | null = () => backendRegistry.getCurrentEngineId()) {
    ipc.handle('util:getModels', async (_event, options = {}) => {
        const { force } = normalizeModelRequestOptions(options);
        const engineId = getEngineId() || '';
        const kept = cache.get(engineId);
        if (!force && kept && Date.now() - kept.at < MODEL_CACHE_TTL_MS) return kept.models;

        let models: any[] = [];
        try {
            const result = await internalRequest('models.list', {});
            if (result?.ok) models = normalizeGatewayModels(result.data?.models || result.data);
        } catch (err) {
            console.warn('util:getModels: the engine gave no models:', err.message);
        }
        // Not kept, so that the engine is asked again when it runs.
        if (models.length === 0) return FALLBACK_MODELS;
        cache.set(engineId, { models, at: Date.now() });
        return models;
    });
}
