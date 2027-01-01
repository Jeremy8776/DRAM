/**
 * Reads the model servers the user saved, from `modelServers.<id>`:
 * `{ name, baseUrl, model, apiKey }`. The key is kept encrypted, because of its name.
 * Pure. An entry that is not complete is left out, so it cannot stop DRAM from starting.
 *
 * shortcut: read once at launch. Read again on change when Settings has a place to edit them.
 */
import type { ModelServer } from './http-rest-backend.js';

const ID = /^[a-z0-9-]{1,40}$/;

function isWebAddress(value: unknown): value is string {
  return typeof value === 'string' && URL.canParse(value) && /^https?:$/.test(new URL(value).protocol);
}

export function readModelServers(saved: unknown): ModelServer[] {
  if (!saved || typeof saved !== 'object') return [];
  const servers: ModelServer[] = [];
  for (const [id, entry] of Object.entries(saved as Record<string, any>)) {
    if (!ID.test(id) || !isWebAddress(entry?.baseUrl) || typeof entry.model !== 'string' || !entry.model) continue;
    servers.push({
      // The prefix keeps a saved name from replacing one of DRAM's own engines.
      id: `server-${id}`,
      name: typeof entry.name === 'string' && entry.name ? entry.name : new URL(entry.baseUrl).host,
      baseUrl: entry.baseUrl,
      model: entry.model,
      apiKey: typeof entry.apiKey === 'string' && entry.apiKey ? entry.apiKey : null
    });
  }
  return servers;
}
