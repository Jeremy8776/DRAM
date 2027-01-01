/**
 * Talks to OpenAI-compatible HTTP daemons (Hermes, LocalAI) over REST and SSE.
 *
 * shortcut: not registered yet. DRAM's renderer sends `chat.send` with `sessionKey` and `message`
 * and expects gateway chat events back, but this reads `params.messages` and returns plain
 * `{ text }` updates. Add it to register-backends.ts once that translation exists.
 */
import type { BackendTier, EngineResponder, GatewayEngine, ModelInfo } from './backend-registry.js';
import { streamLines } from './stream-lines.js';

export class HttpRestBackend implements GatewayEngine {
  id: string;
  name: string;
  tier: BackendTier = 'standalone-daemon';
  
  private baseUrl: string;
  private apiKey: string | null;
  private primaryModel: string;
  private connected = false;

  constructor(id: string, name: string, baseUrl: string, primaryModel: string, apiKey: string | null = null) {
    this.id = id;
    this.name = name;
    this.baseUrl = baseUrl.replace(/\/+$/, ''); // Remove trailing slashes
    this.primaryModel = primaryModel;
    this.apiKey = apiKey;
  }

  async isAvailable(): Promise<boolean> {
    try {
      // Check if the daemon is reachable
      const res = await fetch(`${this.baseUrl}/v1/models`, {
        headers: this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {}
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  async initialize(): Promise<void> {
    const available = await this.isAvailable();
    if (!available) {
      throw new Error(`HTTP Daemon at ${this.baseUrl} is unreachable.`);
    }
    this.connected = true;
  }

  async shutdown(): Promise<void> {
    // Standalone daemons are managed externally, so we just drop the connection state
    this.connected = false;
  }

  isConnected(): boolean {
    return this.connected;
  }

  async executeRequest(request: any, onUpdate: EngineResponder): Promise<void> {
    if (!this.isConnected()) {
      onUpdate(false, undefined, new Error(`Backend ${this.id} is not connected`));
      return;
    }

    try {
      if (request.method !== 'chat.send') {
        onUpdate(false, undefined, new Error(`Method ${request.method} not supported by HTTP REST backend`));
        return;
      }

      // Convert DRAM format to OpenAI format
      const openaiMessages = request.params?.messages?.map((m: any) => ({
        role: m.role,
        content: m.content
      })) || [];

      const response = await fetch(`${this.baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {})
        },
        body: JSON.stringify({
          model: this.primaryModel,
          messages: openaiMessages,
          stream: true
        })
      });

      if (!response.ok) {
        throw new Error(`HTTP API error: ${response.status} ${response.statusText}`);
      }

      if (!response.body) {
        throw new Error('No response body stream');
      }

      // OpenAI streams Server-Sent Events: one `data: <json>` line per token, then `data: [DONE]`.
      for await (const line of streamLines(response.body as any)) {
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') break;
        const content = JSON.parse(data).choices?.[0]?.delta?.content;
        if (content) onUpdate(true, { text: content });
      }
      onUpdate(true, { type: 'hello-ok' });

    } catch (err) {
      onUpdate(false, undefined, err);
    }
  }

  async getModels(): Promise<ModelInfo[]> {
    try {
      const res = await fetch(`${this.baseUrl}/v1/models`, {
        headers: this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {}
      });
      if (!res.ok) throw new Error('Failed to fetch models');
      
      const data = await res.json() as any;
      return (data.data || []).map((m: any) => ({
        id: m.id,
        name: m.id,
        capabilities: ['chat']
      }));
    } catch {
      return [{ id: this.primaryModel, name: this.primaryModel, capabilities: ['chat'] }];
    }
  }
}
