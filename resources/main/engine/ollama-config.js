/**
 * Keeps models.providers.ollama in a shape OpenClaw accepts.
 *
 * OpenClaw refuses the whole config, so the gateway never starts, when an
 * explicit Ollama provider has no `models` list. DRAM 0.1.10 and earlier wrote
 * exactly that. OpenClaw also only discovers local Ollama models when no
 * explicit entry exists, so DRAM must not write one for the default host.
 *
 * Invariant: an entry with models in its list is the user's own. It keeps every field,
 * except an apiKey that only points at an unset OLLAMA_API_KEY, which also stops the gateway.
 */
const DEFAULT_BASE_URLS = new Set(['http://localhost:11434', 'http://127.0.0.1:11434']);
const API_KEY_PLACEHOLDER = '${OLLAMA_API_KEY}';

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isDefaultBaseUrl(rawUrl) {
  const root = String(rawUrl || '').trim().toLowerCase().replace(/\/+$/, '').replace(/\/v1$/, '');
  return !root || DEFAULT_BASE_URLS.has(root);
}

/** True for an entry some DRAM version wrote itself: no fields of the user's and no models. */
function isDramStub(entry) {
  return Object.entries(entry).every(([key, value]) => {
    if (key === 'baseUrl') return true;
    if (key === 'models') return !Array.isArray(value) || value.length === 0;
    const text = String(value || '').trim();
    if (key === 'api') return !text || text.toLowerCase() === 'openai-completions';
    if (key === 'apiKey') return !text || text === API_KEY_PLACEHOLDER;
    return false;
  });
}

/** Adds the scheme and the /v1 suffix OpenClaw needs. Returns '' for a host that is not a URL. */
function toBaseUrl(rawHost) {
  const host = String(rawHost || '').trim();
  const fullUrl = /^https?:\/\//i.test(host) ? host : `http://${host}`;
  if (!URL.canParse(fullUrl)) return '';
  const url = fullUrl.replace(/\/+$/, '');
  return /\/v1(\/|$)/.test(url) ? url : `${url}/v1`;
}

/**
 * Returns the provider entry to store, or null when there should be none.
 * @param {object|undefined} entry - The current models.providers.ollama value.
 * @param {{hasApiKey?: boolean}} options - Whether the gateway will get an OLLAMA_API_KEY.
 */
export function normalizeOllamaProvider(entry, { hasApiKey = Boolean(process.env.OLLAMA_API_KEY?.trim()) } = {}) {
  if (!isPlainObject(entry)) return null;
  if (isDramStub(entry) && isDefaultBaseUrl(entry.baseUrl)) return null;
  const next = Array.isArray(entry.models) ? { ...entry } : { ...entry, models: [] };
  if (!hasApiKey && String(next.apiKey || '').trim() === API_KEY_PLACEHOLDER) delete next.apiKey;
  return next;
}

/**
 * Applies the Ollama host chosen in DRAM's settings to the current entry.
 * An empty host removes DRAM's own entry but never one the user wrote. A host that was
 * never set in DRAM, or is not a URL, leaves the entry's own host alone.
 */
export function applyOllamaHost(entry, rawHost, options) {
  const current = isPlainObject(entry) ? entry : {};
  if (rawHost === undefined || rawHost === null) return normalizeOllamaProvider(current, options);
  if (!String(rawHost).trim()) return isDramStub(current) ? null : normalizeOllamaProvider(current, options);
  const baseUrl = toBaseUrl(rawHost);
  return normalizeOllamaProvider(baseUrl ? { ...current, baseUrl } : current, options);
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
