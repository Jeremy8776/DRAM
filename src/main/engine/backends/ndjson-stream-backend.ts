/**
 * Drives CLI tools that read and write one JSON object per line.
 *
 * shortcut: not registered yet. DRAM's renderer sends `chat.send` with `sessionKey` and `message`
 * and expects gateway chat events back, but this reads `params.messages` and returns plain
 * `{ text }` updates. Add it to register-backends.ts once that translation exists.
 */
import type { BackendTier, EngineResponder, GatewayEngine, ModelInfo } from './backend-registry.js';
import { spawn, execFile, ChildProcess } from 'child_process';
import { promisify } from 'util';
import readline from 'readline';

const execFileAsync = promisify(execFile);

export class NdjsonStreamBackend implements GatewayEngine {
  id: string;
  name: string;
  tier: BackendTier = 'universal-runner';
  
  private process: ChildProcess | null = null;
  private command: string;
  private args: string[];
  
  // Track active request to route stdout back to the correct IPC callback
  private activeRequestCallback: EngineResponder | null = null;

  constructor(id: string, name: string, command: string, args: string[] = []) {
    this.id = id;
    this.name = name;
    this.command = command;
    this.args = args;
  }

  async isAvailable(): Promise<boolean> {
    try {
      await execFileAsync(process.platform === 'win32' ? 'where' : 'which', [this.command], { windowsHide: true });
      return true;
    } catch {
      return false;
    }
  }

  async initialize(): Promise<void> {
    if (this.process) return;

    return new Promise((resolve, reject) => {
      this.process = spawn(this.command, this.args, {
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe']
      });

      this.process.on('error', (err) => {
        console.error(`[NdjsonStreamBackend] Failed to start ${this.command}:`, err);
        this.process = null;
        reject(err);
      });

      // Without this, a tool that exits mid-answer leaves its request waiting for ever.
      const child = this.process;
      child.on('exit', (code) => {
        if (this.process && this.process !== child) return;
        this.process = null;
        const pending = this.activeRequestCallback;
        this.activeRequestCallback = null;
        pending?.(false, undefined, new Error(`${this.command} exited (code ${code})`));
      });

      if (!this.process.stdout) {
        reject(new Error('Process started without stdout'));
        return;
      }

      // Setup NDJSON parser on stdout
      const rl = readline.createInterface({
        input: this.process.stdout,
        crlfDelay: Number.POSITIVE_INFINITY
      });

      rl.on('line', (line) => {
        if (!line.trim() || !this.activeRequestCallback) return;
        try {
          const parsed = JSON.parse(line);
          // Assuming CLI tools output { text: "chunk" } or { type: "done" }
          if (parsed.text) {
            this.activeRequestCallback(true, { text: parsed.text });
          }
          if (parsed.type === 'done' || parsed.done) {
            this.activeRequestCallback(true, { type: 'hello-ok' });
            this.activeRequestCallback = null; // Request complete
          }
        } catch (e) {
          // Ignore non-JSON lines (might be raw logs)
          console.error('[NdjsonStreamBackend] Failed to parse stdout:', line);
        }
      });

      // Assume initialized if it doesn't crash immediately
      setTimeout(() => {
        if (this.isConnected()) resolve();
        else reject(new Error('Process died during init'));
      }, 500);
    });
  }

  async shutdown(): Promise<void> {
    if (this.process) {
      this.process.kill();
      this.process = null;
    }
  }

  isConnected(): boolean {
    return this.process !== null && !this.process.killed;
  }

  async executeRequest(request: any, onUpdate: EngineResponder): Promise<void> {
    if (!this.isConnected() || !this.process?.stdin) {
      onUpdate(false, undefined, new Error(`Backend ${this.id} is not connected`));
      return;
    }

    if (this.activeRequestCallback) {
      onUpdate(false, undefined, new Error('Another request is already in progress'));
      return;
    }

    try {
      // Bind callback to intercept stdout
      this.activeRequestCallback = onUpdate;

      // Write NDJSON request to stdin
      const payload = JSON.stringify(request) + '\n';
      this.process.stdin.write(payload);
    } catch (err) {
      this.activeRequestCallback = null;
      onUpdate(false, undefined, err);
    }
  }

  async getModels(): Promise<ModelInfo[]> {
    return [
      { id: this.id, name: this.name, capabilities: ['chat', 'tools'] }
    ];
  }
}
