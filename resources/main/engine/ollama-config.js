/**
 * Keeps models.providers.ollama in a shape OpenClaw accepts.
 *
 * OpenClaw refuses the whole config, so the gateway never starts, when an
 * explicit Ollama provider has no `models` list. DRAM 0.1.10 and earlier wrote
 * exactly that. OpenClaw also only discovers local Ollama models when no
 * explicit entry exists, so DRAM must not write one for the default host.
 *
 * Invariant: an entry with a `models` list is the user's own and keeps every field.
 */
const DEFAULT_BASE_URLS = new Set(['http://localhost:11434', 'http://127.0.0.1:11434']);
const DRAM_WRITTEN_KEYS = new Set(['baseUrl', 'models']);

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isDefaultBaseUrl(rawUrl) {
  const root = String(rawUrl || '').trim().toLowerCase().replace(/\/+$/, '').replace(/\/v1$/, '');
  return !root || DEFAULT_BASE_URLS.has(root);
}

/** True for an entry DRAM wrote itself: no fields of the user's and no models. */
function isDramStub(entry) {
  return Object.keys(entry).every((key) => DRAM_WRITTEN_KEYS.has(key))
    && !(Array.isArray(entry.models) && entry.models.length > 0);
}

/**
 * Returns the provider entry to store, or null when there should be none.
 * @param {object|undefined} entry - The current models.providers.ollama value.
 */
export function normalizeOllamaProvider(entry) {
  if (!isPlainObject(entry)) return null;
  if (isDramStub(entry) && isDefaultBaseUrl(entry.baseUrl)) return null;
  return Array.isArray(entry.models) ? entry : { ...entry, models: [] };
}

/**
 * Applies the Ollama host chosen in DRAM's settings to the current entry.
 * An empty host removes DRAM's own entry but never one the user wrote.
 */
export function applyOllamaHost(entry, rawHost) {
  const current = isPlainObject(entry) ? entry : {};
  const host = String(rawHost || '').trim();
  if (!host) return isDramStub(current) ? null : normalizeOllamaProvider(current);
  const baseUrl = host.includes('/v1') ? host : `${host.replace(/\/+$/, '')}/v1`;
  return normalizeOllamaProvider({ ...current, baseUrl });
}

/** Repairs an entry left on disk by an earlier DRAM version, before the gateway reads it. */
export function repairOllamaProvider(config) {
  const providers = config?.models?.providers;
  if (!isPlainObject(providers) || !Object.prototype.hasOwnProperty.call(providers, 'ollama')) return config;
  const { ollama, ...others } = providers;
  const repaired = normalizeOllamaProvider(ollama);
  return {
    ...config,
    models: { ...config.models, providers: repaired ? { ...others, ollama: repaired } : others }
  };
}
