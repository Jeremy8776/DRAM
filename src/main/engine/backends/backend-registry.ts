/**
 * DRAM Backend Registry
 * Holds every gateway engine DRAM can talk to and routes requests to the active one.
 *
 * Invariants:
 * - Selecting an engine does not start it. Switching does.
 * - A failed switch leaves the previous engine active and running.
 * - Switches run one at a time, so a quick second switch cannot leave an engine running unowned.
 */
import { EventEmitter } from 'events';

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

/** Where the user's choice of engine is saved. */
export const ENGINE_SETTING_KEY = 'gateway.currentEngine';

export type EngineResponder = (ok: boolean, data: any, error?: any) => void;

/**
 * Unified interface that ALL backend engines must implement.
 * This abstracts away whether the engine is WebSocket, NDJSON stdout, or REST.
 */
export interface GatewayEngine {
  id: string;          // e.g., 'openclaw', 'claude-code', 'pi'
  name: string;        // e.g., 'OpenClaw', 'Claude Code'
  tier: BackendTier;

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
   * Optional usage data tracking.
   */
  getUsageData?(): Promise<any>;

  /**
   * Reads and writes the engine's own config file. Only for engines whose config DRAM manages.
   */
  getConfigIo?(): Promise<{ loadConfig(): any; writeConfigFile(config: any): Promise<any> }>;

  /**
   * Token the renderer needs to reach the engine, if the engine issues one.
   */
  getEmbeddedToken?(): string | null;
}

export class BackendRegistry extends EventEmitter {
  private engines: Map<string, GatewayEngine> = new Map();
  private currentEngine: GatewayEngine | null = null;
  private lastSwitch: Promise<unknown> = Promise.resolve();

  registerEngine(engine: GatewayEngine) {
    this.engines.set(engine.id, engine);
    this.emit('engineRegistered', engine.id);
  }

  hasEngine(engineId: string): boolean {
    return this.engines.has(engineId);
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
   * Starts the given engine, makes it active, then stops the previous one.
   * Rejects if the engine is unknown or does not start.
   */
  async switchEngine(engineId: string): Promise<void> {
    const run = this.lastSwitch.then(() => this.performSwitch(engineId));
    this.lastSwitch = run.catch(() => undefined);
    return run;
  }

  getCurrentEngine(): GatewayEngine | null {
    return this.currentEngine;
  }

  getCurrentEngineId(): string | null {
    return this.currentEngine?.id ?? null;
  }

  /**
   * Routes an IPC request to the active engine.
   */
  async executeRequest(request: any, onUpdate: EngineResponder): Promise<void> {
    if (!this.currentEngine) {
      throw new Error('No active gateway engine selected.');
    }
    return this.currentEngine.executeRequest(request, onUpdate);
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

    await next.initialize();
    this.currentEngine = next;

    if (previous) {
      try {
        await previous.shutdown();
      } catch (err) {
        console.error(`[BackendRegistry] Failed to shut down ${previous.id}:`, err);
      }
    }
    this.emit('engineChanged', engineId);
  }
}

export const backendRegistry = new BackendRegistry();
