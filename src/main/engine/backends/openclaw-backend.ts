/**
 * Adapts the OpenClaw engine (engine/core) to the GatewayEngine interface.
 */
import type { BackendTier, EngineResponder, GatewayEngine, ModelInfo } from './backend-registry.js';

export class OpenClawBackend implements GatewayEngine {
  id = 'openclaw';
  name = 'OpenClaw (Local Daemon)';
  tier: BackendTier = 'standalone-daemon';

  private dramEngine: any;
  private debugLog: (...args: any[]) => void;

  constructor(dramEngine: any, debugLog: (...args: any[]) => void) {
    this.dramEngine = dramEngine;
    this.debugLog = debugLog;
  }

  async isAvailable(): Promise<boolean> {
    return Boolean(await this.dramEngine.findCli());
  }

  async initialize(): Promise<void> {
    await this.dramEngine.initialize();
  }

  async shutdown(): Promise<void> {
    this.debugLog('[OpenClawBackend] Shutting down...');
    await this.dramEngine.stop();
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
    await this.dramEngine.handleRequest(request, onUpdate, undefined);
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

  getEmbeddedToken(): string | null {
    return this.dramEngine.embeddedGatewayToken || null;
  }
}
