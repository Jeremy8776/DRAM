/**
 * The fallback models at launch. The saved ones are shown at once, and the engine's own ones replace them
 * when it has started, which can take seconds.
 */
import { state } from './state.js';

type Options = { saved: string[]; clean: (ids: string[]) => string[]; nameOf: (id: string) => string; onChange: () => void };

function show(chain: string[], nameOf: Options['nameOf']) {
    state.fallbackChain = chain;
    state.models.fallback = { id: chain[0] || 'none', name: chain[0] ? nameOf(chain[0]) : 'None', limit: 100, active: false, cooldown: 0 };
}

/** Returns at once. The promise inside it is for tests. */
export function startFallbacks({ saved, clean, nameOf, onChange }: Options): { engineRead: Promise<void> } {
    show(clean(saved), nameOf);
    const engineRead = (async () => {
        try {
            const result = await window.dram.gateway.getFallbackChain();
            const own = (result?.success && result.fallbacks) || [];
            if (own.length === 0) return;
            show(clean(own), nameOf);
            onChange();
        } catch (err) {
            console.error('Failed to load fallback chain:', err);
        }
    })();
    return { engineRead };
}
