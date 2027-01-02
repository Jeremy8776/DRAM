/**
 * DRAM Backend Registry
 * Holds every gateway engine DRAM can talk to, and sends each request to the right one: a chat's own
 * engine, or the current one for everything else. The current engine is also the one for new chats.
 *
 * Invariants:
 * - Selecting an engine does not start it. Switching does.
 * - There is no current engine until the user has chosen one. Then only a chat with an engine of its own gets an answer.
 * - A failed switch leaves the previous engine active and running.
 * - An engine is stopped only when no open chat uses it.
 * - Switches run one at a time, so a quick second switch cannot leave an engine running unowned.
 */
import { EventEmitter } from 'events';
import type { AgentChatList, EngineCapabilities } from '../../../shared/types/chat.js';

/**
 * Defines the execution tier of the gateway engine.
 * - 'universal-runner': An agent that DRAM starts and stops as its own child process.
 * - 'standalone-daemon': Independent service (e.g. NanoClaw, Hermes HTTP server).
 * - 'direct-api': Remote cloud API (e.g. OpenRouter, Pi).
 */
export type BackendTier = 'universal-runner' | 'standalone-daemon' | 'direct-api';

/**
 * Information about an LLM model available through the engine.
 */
export interface ModelInfo {
  id: string;
  name: string;
  capabilities: string[];
}

/** What the registry needs to know about chats. */
export interface ChatDirectory {
  /** The chat's own engine, or null when it has none yet. */
  engineOf(chatId: string): string | null;
  /** The engines of the chats that are open. */
  enginesInUse(): string[];
  /** A message goes to this engine, so the chat stays with it. */
  settle(chatId: string, engineId: string): void;
  /** Why a message cannot go out at this moment, or null. */
  whyWait?(chatId: string): string | null;
}

/** Methods that are about one chat, which `sessionKey` or `key` names. */
const CHAT_METHOD = /^(chat|sessions|voice)\./;

/** Where the user's choice of engine is saved. */
export const ENGINE_SETTING_KEY = 'gateway.currentEngine';

export type EngineResponder = (ok: boolean, data: any, error?: any) => void;

/**
 * Unified interface that ALL backend engines must implement.
 * This abstracts away whether the engine is WebSocket, NDJSON stdout, or REST.
 */
export interface EngineCanvas {
  /** The address of the server, on this computer. */
  origin: string;
  /** The pages to try, the best first. */
  pages: string[];
  /** The page of the engine's own drawing format. */
  drawings: string;
  /** Says `reload` when a file of the page changed. */
  news: string;
}

/** How DRAM installs an engine and keeps copies of its config. Nothing here gives the config itself. */
export interface EngineInstall {
  /** Repairs the install. The user is asked before it runs. */
  repairCommand: string;
  discover(): Promise<{ installed: boolean; source: string | null; version: string | null; isOpenToNetwork: boolean }>;
  install(version: string): Promise<any>;
  getAvailableVersions(): Promise<string[]>;
  createBackup(): Promise<any>;
  listBackups(): Promise<any[]>;
  restoreBackup(backupPath: string): Promise<any>;
}

export interface GatewayEngine {
  id: string;          // e.g., 'openclaw', 'claude-code', 'pi'
  name: string;        // e.g., 'OpenClaw', 'Claude Code'
  tier: BackendTier;

  /**
   * What the interface may offer for this engine. What is left out is hidden, so an engine without this
   * can only chat.
   */
  getCapabilities?(): Partial<EngineCapabilities>;

  /**
   * Checks if the engine is installed/available on the system.
   */
  isAvailable(): Promise<boolean>;

  /**
   * Spawns the subprocess or establishes the initial connection to the daemon.
   * Must be safe to call again while already running.
   */
  initialize(): Promise<void>;

  /**
   * Kills the subprocess or gracefully closes connections.
   */
  shutdown(): Promise<void>;

  /**
   * Stops everything this engine started, at once and without waiting. Called while DRAM exits.
   */
  forceStop?(): void;

  /**
   * Returns true if the engine is ready for live chat.
   */
  isConnected(): boolean;

  /** True while a turn runs or waits, so that stopping it now would lose work. */
  isBusy?(): boolean;

  /**
   * Explains why `isConnected()` is false, when the engine knows more than "not ready".
   */
  getNotReadyReason?(): string | null;

  /**
   * Executes a request. For streaming requests (like chat), `onUpdate` may be called multiple times.
   * The engine decides what it can serve while disconnected.
   */
  executeRequest(request: any, onUpdate: EngineResponder): Promise<void>;

  /**
   * Returns the list of models supported/installed by this specific engine.
   */
  getModels(): Promise<ModelInfo[]>;

  /**
   * The chats in this folder that the engine keeps itself and DRAM does not have. For an engine with `listsChats`.
   */
  listOwnChats?(folder: string): Promise<AgentChatList>;

  /**
   * Makes one of those the engine's side of a chat in DRAM. `tellsHistory` is false when the engine will not
   * say what was said in it.
   */
  adoptChat?(chatId: string, ownId: string): Promise<{ tellsHistory: boolean }>;

  /**
   * Optional usage data tracking.
   */
  getUsageData?(): Promise<any>;

  /**
   * Reads and writes the engine's own config file. Only for engines whose config DRAM manages.
   */
  getConfigIo?(): Promise<{ loadConfig(): any; writeConfigFile(config: any): Promise<any> }>;

  /** Where its own web server shows a canvas, for an engine that has one. */
  getCanvas?(): EngineCanvas;

  /** For an engine that DRAM can install. */
  getInstall?(): EngineInstall | undefined;
}

const NO_CAPABILITIES: EngineCapabilities = { usesFolder: false, sharesChats: false, usesDramModel: false, sendsInfo: false, tools: 'none', rules: 'none', skills: 'none', memory: 'none', listsChats: false, readsImages: null, canReview: false, takesKeys: false, pages: [] };

export const capabilitiesOf = (engine: GatewayEngine): EngineCapabilities => ({ ...NO_CAPABILITIES, ...engine.getCapabilities?.() });

export class BackendRegistry extends EventEmitter {
  private engines: Map<string, GatewayEngine> = new Map();
  private currentEngine: GatewayEngine | null = null;
  private lastSwitch: Promise<unknown> = Promise.resolve();
  private chats: ChatDirectory = { engineOf: () => null, enginesInUse: () => [], settle: () => { } };
  /** Engines that DRAM has used, so it knows what to stop. It must never stop one that it did not use. */
  private used = new Set<GatewayEngine>();

  registerEngine(engine: GatewayEngine) {
    this.engines.set(engine.id, engine);
    this.emit('engineRegistered', engine.id);
  }

  /** Adds an engine, in place of one with the same id. The old one is stopped first. */
  putEngine(engine: GatewayEngine): Promise<void> {
    return this.inTurn(async () => {
      const old = this.engines.get(engine.id);
      if (old) await this.retire(old);
      this.registerEngine(engine);
      if (old && old === this.currentEngine) this.currentEngine = engine;
    });
  }

  /** Stops an engine and forgets it. The one for new chats has to stay. When `before` fails, nothing changes. */
  removeEngine(engineId: string, before?: () => Promise<void> | undefined): Promise<void> {
    return this.inTurn(async () => {
      const engine = this.requireEngine(engineId);
      if (engine === this.currentEngine) throw new Error(`New chats use ${engine.name}. Choose another agent for them first.`);
      await before?.();
      await this.retire(engine);
      this.engines.delete(engineId);
    });
  }

  /** For a change that a program gets only when it starts. Does nothing when the engine is not running. */
  restartEngine(engineId: string): Promise<void> {
    return this.inTurn(async () => {
      const engine = this.requireEngine(engineId);
      if (!engine.isConnected()) return;
      if (engine.isBusy?.()) throw new Error(`${engine.name} is at work. Try again when it has finished.`);
      await engine.shutdown();
      await this.startEngine(engine);
    });
  }

  useChats(chats: ChatDirectory): void {
    this.chats = chats;
  }

  hasEngine(engineId: string): boolean {
    return this.engines.has(engineId);
  }

  /** Throws when DRAM does not have it. */
  getEngine(engineId: string): GatewayEngine {
    return this.requireEngine(engineId);
  }

  getRegisteredEngines(): GatewayEngine[] {
    return Array.from(this.engines.values());
  }

  /**
   * Marks an engine as active without starting it. Used at launch, before anything runs.
   */
  selectEngine(engineId: string): void {
    this.currentEngine = this.requireEngine(engineId);
  }

  /**
   * Starts the given engine and makes it the one for new chats. Chats that have an engine keep it.
   * Rejects if the engine is unknown or does not start.
   */
  async switchEngine(engineId: string): Promise<void> {
    return this.inTurn(() => this.performSwitch(engineId));
  }

  getCurrentEngine(): GatewayEngine | null {
    return this.currentEngine;
  }

  getCurrentEngineId(): string | null {
    return this.currentEngine?.id ?? null;
  }

  /** The engine of this chat, or the current one. Throws when DRAM no longer has the chat's engine. */
  engineFor(chatId?: unknown): GatewayEngine {
    const own = typeof chatId === 'string' ? this.chats.engineOf(chatId) : null;
    if (own === null) {
      if (!this.currentEngine) throw new Error('Choose an agent first.');
      return this.currentEngine;
    }
    const engine = this.engines.get(own);
    if (!engine) throw new Error(`This chat belongs to "${own}", which DRAM no longer has. Open a new chat to go on.`);
    return engine;
  }

  /** Starts an engine, and remembers to stop it. */
  async startEngine(engine: GatewayEngine): Promise<void> {
    this.used.add(engine);
    await engine.initialize();
  }

  /** Every engine that may be running. */
  getUsedEngines(): GatewayEngine[] {
    return [...new Set([...this.used, ...(this.currentEngine ? [this.currentEngine] : [])])];
  }

  /** Stops the engines that no open chat uses. */
  releaseUnused(): Promise<void> {
    return this.inTurn(() => this.stopUnused());
  }

  /**
   * Sends a request to the engine of its chat, or to the current engine.
   */
  async executeRequest(request: any, onUpdate: EngineResponder): Promise<void> {
    const { method, params } = request;
    const chatId = CHAT_METHOD.test(String(method)) ? params?.sessionKey ?? params?.key : undefined;
    const engine = this.engineFor(chatId);
    if (method === 'chat.send' && typeof chatId === 'string') {
      const why = this.chats.whyWait?.(chatId);
      if (why) throw new Error(why);
      this.chats.settle(chatId, engine.id);
    }
    this.used.add(engine);
    return engine.executeRequest(request, onUpdate);
  }

  private inTurn(change: () => Promise<void>): Promise<void> {
    const run = this.lastSwitch.then(change);
    this.lastSwitch = run.catch(() => undefined);
    return run;
  }

  private async retire(engine: GatewayEngine): Promise<void> {
    this.used.delete(engine);
    await engine.shutdown();
  }

  private requireEngine(engineId: string): GatewayEngine {
    const engine = this.engines.get(engineId);
    if (!engine) throw new Error(`Unknown gateway engine: ${engineId}`);
    return engine;
  }

  private async performSwitch(engineId: string): Promise<void> {
    const next = this.requireEngine(engineId);
    const previous = this.currentEngine;
    if (previous === next) return;

    await this.startEngine(next);
    this.currentEngine = next;

    if (previous) this.used.add(previous);
    await this.stopUnused();
    this.emit('engineChanged', engineId);
  }

  private async stopUnused(): Promise<void> {
    for (const engine of [...this.used]) {
      // Asked again for each one, because a chat can open while another engine stops.
      if (engine === this.currentEngine || this.chats.enginesInUse().includes(engine.id)) continue;
      this.used.delete(engine);
      try {
        await engine.shutdown();
      } catch (err) {
        console.error(`[BackendRegistry] Failed to shut down ${engine.id}:`, err);
      }
    }
  }
}

export const backendRegistry = new BackendRegistry();
