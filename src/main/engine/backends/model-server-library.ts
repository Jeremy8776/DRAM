/**
 * The model servers the user can add: asks one for its models, saves it, and turns it into an engine.
 *
 * Invariants:
 * - Only a server that just answered can be saved, and what is saved is exactly what was asked.
 * - A key is kept encrypted or not at all, and it never goes back to the interface.
 * - A saved key goes only to the address it was typed for.
 */
import type { ModelServerForm, ModelServerList, ModelServerLook } from '../../../shared/types/model-servers.js';
import type { BackendRegistry, GatewayEngine } from './backend-registry.js';
import type { ModelServer } from './http-rest-backend.js';
import { engineIdOf, isExposed, keyNameOf, newServerId, packKey, readAddress, readModelServers, savedIdOf } from './model-servers.js';

export interface SavedServer {
  name: string;
  baseUrl: string;
  model: string;
}

export interface ModelServerDeps {
  engines: BackendRegistry;
  createEngine(server: ModelServer): GatewayEngine & { listModels(): Promise<string[]> };
  /** `set` also takes away a key that an older DRAM kept in the entry. */
  saved: { get(): unknown; set(id: string, server: SavedServer): Promise<boolean>; remove(id: string): Promise<boolean> };
  /** Encrypted storage, or nothing. */
  keys: { get(name: string): string | null; set(name: string, value: string): Promise<boolean>; forget(name: string): Promise<boolean>; canKeep(): boolean };
  debugLog(...args: any[]): void;
}

/** The entries in the plain settings, and the keys in encrypted storage. */
export function keepModelServers(stateManager): Pick<ModelServerDeps, 'saved' | 'keys'> {
  const { secureStorage } = stateManager;
  const at = (id: string) => `modelServers.${id}`;
  const dropOldKey = (id: string) => stateManager.delete(`${at(id)}.apiKey`);
  return {
    saved: {
      get: () => stateManager.get('modelServers'),
      set: async (id, server) => await dropOldKey(id) && await stateManager.set(at(id), server),
      remove: async (id) => await dropOldKey(id) && await stateManager.delete(at(id))
    },
    keys: {
      get: (name) => secureStorage.getSecret(name),
      set: (name, value) => secureStorage.setSecret(name, value),
      forget: (name) => secureStorage.deleteSecret(name),
      canKeep: () => secureStorage.isEncryptionAvailable()
    }
  };
}

export class ModelServerLibrary {
  private deps: ModelServerDeps;
  private found: { server: ModelServer; models: string[] } | null = null;
  private looks = 0;

  constructor(deps: ModelServerDeps) {
    this.deps = deps;
  }

  /** At launch. */
  register(): void {
    for (const server of this.all()) this.deps.engines.registerEngine(this.deps.createEngine(server));
    this.moveOldKeys().catch((err) => this.deps.debugLog('[Models] Could not move the old keys:', err.message));
  }

  private all(): ModelServer[] {
    return readModelServers(this.deps.saved.get(), (id) => this.deps.keys.get(keyNameOf(id)));
  }

  list(): ModelServerList {
    const { engines, keys } = this.deps;
    const servers = this.all().map(({ id, name, baseUrl, model, apiKey }) => ({
      id, name, address: baseUrl, model, hasKey: Boolean(apiKey), isDefault: id === engines.getCurrentEngineId()
    }));
    return { servers, canKeepKeys: keys.canKeep() };
  }

  /** Asks the server for its models. Nothing is saved. */
  async look(form: ModelServerForm): Promise<ModelServerLook> {
    const { engines, createEngine } = this.deps;
    this.found = null;
    const look = ++this.looks;
    const old = form.id === null ? null : this.require(form.id);
    const baseUrl = readAddress(form.address);
    const apiKey = this.chooseKey(form, baseUrl, old);
    const name = form.name || new URL(baseUrl).host;
    const id = old?.id ?? engineIdOf(newServerId(name, engines.getRegisteredEngines().map((engine) => engine.id)));
    const server = { id, name, baseUrl, model: '', apiKey };
    const models = [...new Set(await createEngine(server).listModels())];
    if (look !== this.looks) throw new Error('DRAM asks another server now. Try again.');
    if (models.length === 0) throw new Error(`${name} answered, but it has no models. Add one there, then try again.`);
    this.found = { server, models };
    return {
      name, address: baseUrl, models, model: old && models.includes(old.model) ? old.model : null,
      isKeyExposed: Boolean(apiKey) && isExposed(baseUrl),
      isMoved: old !== null && new URL(old.baseUrl).origin !== new URL(baseUrl).origin
    };
  }

  /** Saves the server that just answered, with this model. Returns the id of its engine. */
  async save(model: string): Promise<string> {
    const { engines, createEngine, saved } = this.deps;
    const { found } = this;
    if (!found?.models.includes(model)) throw new Error('Ask the server for its models first.');
    this.found = null;
    const server = { ...found.server, model };
    const id = savedIdOf(server.id);
    const putBack = await this.changeKey(id, server.apiKey ? packKey(server.baseUrl, server.apiKey) : null);
    if (!await saved.set(id, { name: server.name, baseUrl: server.baseUrl, model })) {
      await putBack();
      throw new Error('DRAM could not save this server.');
    }
    await engines.putEngine(createEngine(server));
    return server.id;
  }

  async remove(engineId: string): Promise<void> {
    const { engines, saved, keys } = this.deps;
    const { id, name } = this.require(engineId);
    this.found = null;
    await engines.removeEngine(id);
    if (!await saved.remove(savedIdOf(id))) throw new Error(`DRAM could not delete ${name}. It comes back at the next start.`);
    if (!await keys.forget(keyNameOf(savedIdOf(id)))) throw new Error(`${name} is removed, but DRAM could not delete its key. It is still saved, encrypted.`);
  }

  /** An older DRAM kept the key in the entry, where the interface can read it. */
  private async moveOldKeys(): Promise<void> {
    const { saved, keys, debugLog } = this.deps;
    for (const { id, name, baseUrl, model, apiKey } of this.all()) {
      const savedId = savedIdOf(id);
      if (!apiKey || !(saved.get() as Record<string, any>)[savedId]?.apiKey) continue;
      const isMoved = await keys.set(keyNameOf(savedId), packKey(baseUrl, apiKey)) && await saved.set(savedId, { name, baseUrl, model });
      if (!isMoved) debugLog(`[Models] Could not move the key of ${id}.`);
    }
  }

  private require(engineId: string): ModelServer {
    const server = this.all().find(({ id }) => id === engineId);
    if (!server) throw new Error('DRAM does not have this model server any more.');
    return server;
  }

  private chooseKey({ key, keepsKey }: ModelServerForm, baseUrl: string, old: ModelServer | null): string | null {
    if (key) {
      if (!/^[\x21-\x7e]+$/.test(key)) throw new Error('A key has only plain letters, digits and signs, without spaces.');
      if (!this.deps.keys.canKeep()) throw new Error('This computer cannot encrypt now, so DRAM keeps no keys.');
      return key;
    }
    if (!keepsKey || !old?.apiKey) return null;
    const { origin } = new URL(old.baseUrl);
    if (origin !== new URL(baseUrl).origin) throw new Error(`The saved key belongs to ${origin}. Type the key for the new address, or untick "Use the saved key".`);
    return old.apiKey;
  }

  /** Returns what brings the old key back. */
  private async changeKey(id: string, packed: string | null): Promise<() => Promise<unknown>> {
    const { keys } = this.deps;
    const name = keyNameOf(id);
    const before = keys.get(name);
    if (packed === before) return async () => { };
    const isDone = packed === null ? await keys.forget(name) : await keys.set(name, packed);
    if (!isDone) throw new Error(`DRAM could not ${packed === null ? 'delete' : 'save'} the key, so nothing changed.`);
    return () => (before === null ? keys.forget(name) : keys.set(name, before));
  }
}
