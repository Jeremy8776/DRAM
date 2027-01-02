/** The models that the engine for new chats lists. None when it does not say, because DRAM cannot know them. */
import { providerOf } from '../../shared/model-id.js';
import { backendRegistry } from '../engine/backends/backend-registry.js';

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
        // An empty list is not kept, so that the engine is asked again when it runs.
        if (models.length > 0) cache.set(engineId, { models, at: Date.now() });
        return models;
    });
}
