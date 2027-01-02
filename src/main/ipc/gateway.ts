/**
 * DRAM IPC - Gateway Handlers
 */
import { backendRegistry } from '../engine/backends/backend-registry.js';

export function registerGatewayHandlers(ipc, secureStorage, _windowManager, debugLog) {
    const engineRequest = async (method, params = {}, timeoutMs = 12000) => {
        return await new Promise((resolve) => {
            let settled = false;
            const finish = (result) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                resolve(result);
            };
            const timer = setTimeout(() => {
                finish({ ok: false, error: { message: `${method} timed out after ${timeoutMs}ms` } });
            }, timeoutMs);

            const req = { type: 'req', id: `${method}-${Date.now()}`, method, params };
            try {
                Promise.resolve(
                    backendRegistry.executeRequest(req, (ok: any, data: any, error: any) => finish({ ok, data, error }))
                ).catch((err: any) => {
                    finish({ ok: false, error: { message: err?.message || String(err || 'Unknown error') } });
                });
            } catch (err: any) {
                finish({ ok: false, error: { message: err?.message || String(err || 'Unknown error') } });
            }
        });
    };
    const ensureConfigIo = async () => {
        const engine = backendRegistry.getCurrentEngine();
        if (!engine?.getConfigIo) throw new Error(`${engine?.name || 'This engine'} keeps its own config`);
        return engine.getConfigIo();
    };

    const toProviderModelId = (modelId) => {
        if (typeof modelId !== 'string' || !modelId.trim()) return null;
        const trimmed = modelId.trim();
        if (trimmed.includes('/')) return trimmed;
        const lower = trimmed.toLowerCase();
        if (lower.includes('claude') || lower.includes('anthropic')) return `anthropic/${trimmed}`;
        if (lower.includes('gpt') || lower.includes('o1') || lower.includes('o3') || lower.includes('openai')) return `openai/${trimmed}`;
        if (lower.includes('gemini') || lower.includes('google')) return `google/${trimmed}`;
        if (lower.includes('groq')) return `groq/${trimmed}`;
        if (lower === 'ollama' || lower.includes(':') || lower.includes('local')) return `ollama/${trimmed}`;
        return trimmed;
    };

    /**
     * Launch DRAM Engine (Internal Core)
     */
    ipc.handle('app:launchGateway', async () => {
        try {
            debugLog('Main: Starting the selected engine...');

            // "Launching" means ensuring initialize() is called, so no external terminal is needed.
            const engine = backendRegistry.getCurrentEngine();
            if (!engine) throw new Error('No active gateway engine selected');
            await backendRegistry.startEngine(engine);

            debugLog('Main: Engine started.');
            return { success: true, status: 'online' };
        } catch (err) {
            debugLog('Main: Failed to start the engine:', err.message);
            console.error('Failed to launch gateway:', err);
            return { success: false, error: err.message, status: 'error' };
        }
    });

    /**
     * Save fallback chain to engine config
     */
    ipc.handle('gateway:saveFallbackChain', async (event, fallbackChain) => {
        try {
            debugLog('Main: Saving fallback chain to engine config:', fallbackChain);
            const { loadConfig, writeConfigFile } = await ensureConfigIo();

            // Load current config
            const cfg = loadConfig();

            // Ensure agents.defaults exists
            if (!cfg.agents) cfg.agents = {};
            if (!cfg.agents.defaults) cfg.agents.defaults = {};
            if (!cfg.agents.defaults.model) cfg.agents.defaults.model = {};

            // Convert fallback chain to engine format
            const formattedFallbacks = (fallbackChain || [])
                .map(toProviderModelId)
                .filter(Boolean);

            cfg.agents.defaults.model.fallbacks = formattedFallbacks;

            await writeConfigFile(cfg);

            debugLog('Main: Fallback chain saved successfully');
            return { success: true, fallbacks: formattedFallbacks };
        } catch (err) {
            debugLog('Main: Failed to save fallback chain:', err.message);
            return { success: false, error: err.message };
        }
    });

    /**
     * Get fallback chain from engine config
     */
    ipc.handle('gateway:getFallbackChain', async () => {
        try {
            const { loadConfig } = await ensureConfigIo();
            const cfg = loadConfig();
            const fallbacks = cfg.agents?.defaults?.model?.fallbacks || [];
            const normalizedFallbacks = (fallbacks || [])
                .map(toProviderModelId)
                .filter(Boolean);
            return { success: true, fallbacks: normalizedFallbacks };
        } catch (err) {
            debugLog('Main: Failed to get fallback chain:', err.message);
            return { success: false, error: err.message, fallbacks: [] };
        }
    });

    /**
     * Patch DRAM config via engine API
     */
    ipc.handle('gateway:patchConfig', async (event, patch) => {
        try {
            if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
                throw new Error('Invalid patch payload');
            }

            const getRes: any = await engineRequest('config.get', {}, 10000);
            if (!getRes.ok) {
                throw new Error(getRes.error?.message || 'Failed to read config');
            }

            const result: any = await engineRequest('config.patch', {
                raw: JSON.stringify(patch),
                baseHash: getRes.data?.hash || 'new'
            }, 15000);

            if (!result.ok) throw new Error(result.error?.message || 'Patch failed');
            return true;
        } catch (err) {
            console.error('gateway:patchConfig error:', err);
            throw err;
        }
    });

}






