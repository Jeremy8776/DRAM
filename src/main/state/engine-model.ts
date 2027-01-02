/** The engine's own model, as DRAM's settings keep it: one for the cloud and one for this computer. Pure. */

const LOCAL_PREFIXES = ['ollama/', 'local/', 'lmstudio/', 'llamacpp/', 'vllm/'];

/** Empty when the engine's config names no model. With a key for Ollama, a bare name such as `qwen3:14b` is one of its models. */
export function modelUpdates(config: any, hasOllamaKey: boolean): { key: string; value: unknown }[] {
    const model = config.agents?.defaults?.model;
    const primary = typeof model === 'string' ? model : model?.primary;
    if (!primary || typeof primary !== 'string') return [];
    const name = primary.trim();
    const looksLikeBareOllama = !name.includes('/') && (name.includes(':') || name.toLowerCase().includes('ollama'));
    const isLocal = LOCAL_PREFIXES.some((prefix) => name.toLowerCase().startsWith(prefix)) || (hasOllamaKey && looksLikeBareOllama);
    return [
        { key: 'settings.primaryModeLocal', value: isLocal },
        isLocal ? { key: 'settings.modelLocal', value: name.includes('/') ? name : `ollama/${name}` } : { key: 'settings.model', value: name }
    ];
}
