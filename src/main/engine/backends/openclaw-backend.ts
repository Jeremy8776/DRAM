/**
 * Adapts the OpenClaw engine (engine/core) to the GatewayEngine interface.
 */
import type { EnginePage } from '../../../shared/types/chat.js';
import type { BackendTier, EngineCanvas, EngineInstall, EngineResponder, GatewayEngine, ModelInfo } from './backend-registry.js';
import { cleanHistory } from './openclaw-history.js';

const GATEWAY_PORT = 18789;
/** Settings pages that it answers, from its own config or from its running gateway. */
const PAGES: EnginePage[] = ['model', 'connections', 'fallbacks', 'skills', 'integrations', 'gateway', 'cron', 'memory', 'health'];

interface OpenClawHooks {
  /** Gets the engine's config functions once, when it first starts. */
  onFirstStart?(modules: any): void;
  /** Kills whatever listens on the port and returns the process ids. */
  killOnPort?(port: number): string[];
  install?: EngineInstall;
}

export class OpenClawBackend implements GatewayEngine {
  id = 'openclaw';
  name = 'OpenClaw';
  tier: BackendTier = 'standalone-daemon';

  private dramEngine: any;
  private debugLog: (...args: any[]) => void;
  private hooks: OpenClawHooks;
  private hasStarted = false;

  constructor(dramEngine: any, debugLog: (...args: any[]) => void, hooks: OpenClawHooks = {}) {
    this.dramEngine = dramEngine;
    this.debugLog = debugLog;
    this.hooks = hooks;
  }

  getCapabilities() {
    return { sharesChats: true, usesDramModel: true, tools: 'own' as const, rules: 'own' as const, skills: 'own' as const, memory: 'own' as const, pages: PAGES };
  }

  async isAvailable(): Promise<boolean> {
    return Boolean(await this.dramEngine.findCli());
  }

  async initialize(): Promise<void> {
    await this.dramEngine.initialize();
    if (this.hasStarted) return;
    this.hasStarted = true;
    this.hooks.onFirstStart?.(this.dramEngine.modules);
  }

  async shutdown(): Promise<void> {
    this.debugLog('[OpenClawBackend] Shutting down...');
    await this.dramEngine.stop();
  }

  forceStop(): void {
    const killed = this.hooks.killOnPort?.(GATEWAY_PORT) || [];
    if (killed.length > 0) console.log(`[OpenClawBackend] Forced cleanup. Killed PIDs: ${killed.join(', ')}`);
  }

  isConnected(): boolean {
    const wsReady = Boolean(this.dramEngine.ws && this.dramEngine.ws.readyState === 1);
    return wsReady && !this.dramEngine.configOnlyMode;
  }

  getNotReadyReason(): string {
    return this.dramEngine.configOnlyMode
      ? 'Gateway initialized in config-only mode (WebSocket auth/connect failed).'
      : 'Gateway WebSocket is not ready after initialization.';
  }

  /**
   * The engine starts itself if needed, and still answers config and status
   * requests in config-only mode, so this does not check `isConnected()`.
   */
  async executeRequest(request: any, onUpdate: EngineResponder): Promise<void> {
    const answer: EngineResponder = request?.method === 'chat.history' ? (ok, data, ...rest) => onUpdate(ok, cleanHistory(data), ...rest) : onUpdate;
    await this.dramEngine.handleRequest(request, answer, undefined);
  }

  async getModels(): Promise<ModelInfo[]> {
    const model = this.dramEngine.loadConfig()?.agents?.defaults?.model;
    return [model?.primary, ...(model?.fallbacks || [])]
      .filter(Boolean)
      .map((id: string) => ({ id, name: id, capabilities: [] }));
  }

  getUsageData(): Promise<any> {
    return new Promise((resolve, reject) => {
      this.executeRequest({ method: 'usage.status', params: {} }, (ok, data, error) => {
        if (ok) resolve(data);
        else reject(error);
      }).catch(reject);
    });
  }

  async getConfigIo() {
    await this.initialize();
    const { loadConfig, writeConfigFile } = this.dramEngine.modules || {};
    if (typeof loadConfig !== 'function' || typeof writeConfigFile !== 'function') {
      throw new Error('Engine config I/O is not available');
    }
    return { loadConfig, writeConfigFile };
  }

  getInstall(): EngineInstall | undefined {
    return this.hooks.install;
  }

  getCanvas(): EngineCanvas {
    const place = `127.0.0.1:${GATEWAY_PORT}`;
    const pages = `http://${place}/__openclaw__`;
    return { origin: `http://${place}`, pages: [`${pages}/canvas/`, `${pages}/canvas/index.html`], drawings: `${pages}/a2ui`, news: `ws://${place}/__openclaw__/ws` };
  }
}
