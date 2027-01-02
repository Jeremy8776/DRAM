/**
 * DRAM Agent Utility Functions
 * Helper logic for model identification and progress labeling.
 */
import { state } from './state.js';

/**
 * Resolve a session ID from various payload formats.
 */
export function resolveKnownSessionId(candidate: any) {
    const raw = String(candidate || '').trim();
    if (!raw) return null;

    const options = new Set([raw]);
    if (raw.includes(':')) {
        const parts = raw.split(':').filter(Boolean);
        if (parts.length > 0) options.add(parts[parts.length - 1]);
        if (parts.length > 1) options.add(parts[1]);
    }

    for (const option of options) {
        if (state.sessions.some((s) => s.id === option)) return option;
    }

    return null;
}

/**
 * Determine if a model identifier represents a local (Ollama/LlamaCpp) instance.
 */
export function isLocalModelIdentifier(modelId: string, providerName: string) {
    const provider = String(providerName || '').toLowerCase();
    const model = String(modelId || '').toLowerCase();
    if (provider === 'ollama' || provider === 'local' || provider === 'lmstudio' || provider === 'llamacpp' || provider === 'vllm') {
        return true;
    }
    if (!model) return false;
    return model.startsWith('ollama/')
        || model.startsWith('local/')
        || model.includes('/local')
        || model.includes('ollama')
        || model.includes('lmstudio')
        || model.includes('llama.cpp')
        || model.includes('llamacpp')
        || model.includes('vllm');
}
