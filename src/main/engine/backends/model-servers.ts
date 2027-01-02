/**
 * Reads the model servers the user saved, from `modelServers.<id>`: `{ name, baseUrl, model }`.
 * The key of each is in encrypted storage, together with the address it was typed for (`packKey`).
 * Pure. An entry that is not complete is left out, so it cannot stop DRAM from starting.
 */
import type { ModelServer } from './http-rest-backend.js';

const ID = /^[a-z0-9-]{1,40}$/;
/** Keeps a saved name from replacing one of DRAM's own engines. */
const PREFIX = 'server-';
/** Names that mean a computer nearby. Few of those have a certificate. */
const NEARBY = /^(\[.*\]|[\d.]+|[^.]+|.+\.local)$/;
const THIS_COMPUTER = /^(localhost|127\.[\d.]+|\[::1\])$/;

export const engineIdOf = (id: string) => `${PREFIX}${id}`;
export const savedIdOf = (engineId: string) => engineId.slice(PREFIX.length);

/** The name in encrypted storage. The ":" keeps it apart from secrets that the list of tool servers can name. */
export const keyNameOf = (id: string) => `model-server:${id}`;

/** A key belongs to one address, so a changed address in the settings file cannot send it elsewhere. */
export const packKey = (baseUrl: string, key: string) => `${new URL(baseUrl).origin} ${key}`;

export function unpackKey(baseUrl: string, packed: string | null): string | null {
  const origin = `${new URL(baseUrl).origin} `;
  return packed?.startsWith(origin) ? packed.slice(origin.length) || null : null;
}

function isWebAddress(value: unknown): value is string {
  return typeof value === 'string' && URL.canParse(value) && /^https?:$/.test(new URL(value).protocol);
}

/** Turns what the user typed into an address. `localhost:1234` is enough. */
export function readAddress(typed: string): string {
  const text = typed.trim();
  let full = text;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
    const near = `http://${text}`;
    full = URL.canParse(near) && NEARBY.test(new URL(near).hostname) ? near : `https://${text}`;
  }
  if (!text || !isWebAddress(full)) throw new Error('This is not a web address. Give one such as http://localhost:1234.');
  const url = new URL(full);
  if (url.username || url.password || url.search || url.hash) throw new Error('Give only the address, without a name, a key, "?" or "#". The key has its own field.');
  // People copy the address from an example request.
  return `${url.origin}${url.pathname.replace(/\/+$/, '').replace(/\/(chat\/completions|models)$/, '')}`;
}

/** True when others on the way could read the key. */
export function isExposed(baseUrl: string): boolean {
  const { protocol, hostname } = new URL(baseUrl);
  return protocol === 'http:' && !THIS_COMPUTER.test(hostname);
}

/** An id made from the name, and not in `taken`, which has ids of engines. */
export function newServerId(name: string, taken: string[]): string {
  const word = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 32).replace(/^-+|-+$/g, '') || 'model';
  let id = word;
  for (let n = 2; taken.includes(engineIdOf(id)); n++) id = `${word}-${n}`;
  return id;
}

/** `keyOf` gives what `packKey` made. An entry from an older DRAM can still have its key in it. */
export function readModelServers(saved: unknown, keyOf: (id: string) => string | null = () => null): ModelServer[] {
  if (!saved || typeof saved !== 'object') return [];
  const servers: ModelServer[] = [];
  for (const [id, entry] of Object.entries(saved as Record<string, any>)) {
    if (!ID.test(id) || !isWebAddress(entry?.baseUrl) || typeof entry.model !== 'string' || !entry.model) continue;
    servers.push({
      id: engineIdOf(id),
      name: typeof entry.name === 'string' && entry.name ? entry.name : new URL(entry.baseUrl).host,
      baseUrl: entry.baseUrl,
      model: entry.model,
      apiKey: unpackKey(entry.baseUrl, keyOf(id)) ?? (typeof entry.apiKey === 'string' && entry.apiKey ? entry.apiKey : null)
    });
  }
  return servers;
}
