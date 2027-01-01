/**
 * Runs coding agents through `ollama launch <agent>`.
 *
 * shortcut: not registered yet. DRAM's renderer sends `chat.send` with `sessionKey` and `message`
 * and expects gateway chat events back, but this reads `params.messages` and returns plain
 * `{ text }` updates. Add it to register-backends.ts once that translation exists.
 */
import type { BackendTier, EngineResponder, GatewayEngine, ModelInfo } from './backend-registry.js';
import { streamLines } from './stream-lines.js';
import { spawn, exec, ChildProcess } from 'child_process';
import { promisify } from 'util';

const execAsync = promisify(exec);

export class OllamaAgentBackend implements GatewayEngine {
  id: string;
  name: string;
  tier: BackendTier = 'universal-runner';
  
  private process: ChildProcess | null = null;
  private port = 11434;
  private agentId: string; // 'claude', 'codex', 'opencode', 'pi', etc.

  constructor(agentId: string, name: string) {
    this.id = `ollama-${agentId}`;
    this.agentId = agentId;
    this.name = name;
  }

  async isAvailable(): Promise<boolean> {
    try {
      const { stdout } = await execAsync('ollama --version');
      return stdout.includes('ollama');
    } catch {
      return false;
    }
  }

  async initialize(): Promise<void> {
    if (this.process) return;

    return new Promise((resolve, reject) => {
      // Spawn `ollama launch <agent>` in the background
      this.process = spawn('ollama', ['launch', this.agentId], {
        detached: true,
        windowsHide: true,
      });

      this.process.on('error', (err) => {
        console.error(`[OllamaAgentBackend] Failed to launch ${this.agentId}:`, err);
        this.process = null;
        reject(err);
      });

      // `killed` only covers our own kill(), so clear the handle when the agent exits by itself.
      const child = this.process;
      child.on('exit', () => {
        if (this.process === child) this.process = null;
      });

      // Give Ollama a few seconds to boot the agent sandbox and bind the port
      setTimeout(() => {
        if (this.process && !this.process.killed) {
          resolve();
        } else {
          reject(new Error(`Ollama agent process for ${this.agentId} died during startup.`));
        }
      }, 3000);
    });
  }

  async shutdown(): Promise<void> {
    if (this.process) {
      if (process.platform === 'win32') {
        // Kill tree on Windows to ensure sandboxed agents die too
        exec(`taskkill /pid ${this.process.pid} /T /F`);
      } else {
        process.kill(-(this.process.pid as number));
      }
      this.process = null;
    }
  }

  isConnected(): boolean {
    return this.process !== null && !this.process.killed;
  }

  async executeRequest(request: any, onUpdate: EngineResponder): Promise<void> {
    if (!this.isConnected()) {
      onUpdate(false, undefined, new Error(`Ollama agent ${this.agentId} is not connected`));
      return;
    }

    try {
      // Assuming Ollama unifies agent interaction over its standard API endpoints
      // Translate DRAM chat request to Ollama API format
      const isChat = request.method === 'chat.send';
      if (!isChat) {
        onUpdate(false, undefined, new Error(`Method ${request.method} not supported by Ollama agent`));
        return;
      }

      const ollamaMessages = request.params?.messages?.map((m: any) => ({
        role: m.role,
        content: m.content
      })) || [];

      const response = await fetch(`http://127.0.0.1:${this.port}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: this.agentId, // Tell Ollama which agent/model to route to
          messages: ollamaMessages,
          stream: true
        })
      });

      if (!response.ok) {
        throw new Error(`Ollama API error: ${response.statusText}`);
      }

      if (!response.body) {
        throw new Error('No response body stream');
      }

      // Ollama streams one JSON object per line and sets `done` on the last one.
      for await (const line of streamLines(response.body as any)) {
        const parsed = JSON.parse(line);
        if (parsed.error) throw new Error(parsed.error);
        if (parsed.message?.content) onUpdate(true, { text: parsed.message.content });
        if (parsed.done) onUpdate(true, { type: 'hello-ok' });
      }

    } catch (err) {
      onUpdate(false, undefined, err);
    }
  }

  async getModels(): Promise<ModelInfo[]> {
    // Return the agent itself as the primary model/target
    return [
      {
        id: this.agentId,
        name: this.name,
        capabilities: ['chat', 'tools']
      }
    ];
  }
}
