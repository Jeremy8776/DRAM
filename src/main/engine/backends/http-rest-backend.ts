/**
 * Chats with a plain model server that speaks the OpenAI chat API (Ollama, LM Studio, llama.cpp,
 * vLLM, LocalAI). The server is not an agent: it has no tools and forgets every request, so DRAM
 * keeps the conversation and sends it again with each message.
 *
 * Invariants:
 * - One turn at a time in each chat. Every message ends with one `final` or `error` chat event.
 * - A failed message is not added to the conversation, so it cannot break the messages after it.
 * - DRAM does not start or stop the server. It only connects.
 */
import { randomUUID } from 'crypto';
import type { GetBrief } from '../../brain/chat-brief.js';
import type { SessionInfo } from '../../../shared/types/session-info.js';
import { failTurn, finishTurn, noteFrame, startTurn, translateUpdate } from './acp-translate.js';
import type { ChatFrame, TranscriptMessage } from './acp-translate.js';
import type { BackendTier, EngineResponder, GatewayEngine, ModelInfo } from './backend-registry.js';
import type { ChatStore } from './chat-files.js';
import { readImages } from './chat-images.js';
import type { ChatImage } from './chat-images.js';
import { readReply } from './http-reply.js';
import type { Reply } from './http-reply.js';
import type { ImageStore } from './image-files.js';
import { TurnQueue } from './turn-queue.js';

/** Long enough for a busy server, short enough for a list of engines on screen. */
const PROBE_TIMEOUT_MS = 5_000;
const MAX_TRANSCRIPT = 200;

export interface ModelServer {
  id: string;
  name: string;
  /** With or without `/v1` at the end. */
  baseUrl: string;
  model: string;
  apiKey?: string | null;
  tier?: BackendTier;
}

export interface HttpRestDeps {
  send(channel: 'socket:data' | 'socket:status', data: unknown): void;
  chats: ChatStore;
  images: ImageStore;
  /** What the user wants every model to know. It goes along with each message and is not kept in the chat. */
  brief?: GetBrief;
  debugLog(...args: any[]): void;
}

interface Message extends TranscriptMessage {
  images?: ChatImage[];
  /** The names of the same images in the store, once they are saved. */
  imageFiles?: string[];
}

/** The server is gone, as opposed to an answer that says no. */
class Unreachable extends Error { }

export class HttpRestBackend implements GatewayEngine {
  id: string;
  name: string;
  tier: BackendTier;

  private server: ModelServer;
  private deps: HttpRestDeps;
  private baseUrl: string;
  private connected = false;
  private chats = new Map<string, Promise<Message[]>>();
  private turns = new TurnQueue();
  /** The reply that is running in each chat. */
  private replies = new Map<string, AbortController>();
  /** The last remark about the brief in each chat, so that it is not said with every message. */
  private told = new Map<string, string>();

  constructor(server: ModelServer, deps: HttpRestDeps) {
    this.server = server;
    this.id = server.id;
    this.name = server.name;
    this.tier = server.tier ?? 'standalone-daemon';
    this.deps = deps;
    this.baseUrl = `${server.baseUrl.replace(/\/+$/, '').replace(/\/v1$/, '')}/v1`;
  }

  /** True when something answers, even if it refuses the key. Connecting then says what is wrong. */
  async isAvailable(): Promise<boolean> {
    try {
      const response = await this.fetch('/models', { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
      await response.body?.cancel();
      return true;
    } catch {
      return false;
    }
  }

  async initialize(): Promise<void> {
    if (this.connected) return;
    await this.listModels();
    this.connected = true;
  }

  async shutdown(): Promise<void> {
    this.connected = false;
    this.forceStop();
  }

  forceStop(): void {
    this.turns.cancelAll();
    for (const reply of this.replies.values()) reply.abort();
  }

  isConnected(): boolean {
    return this.connected;
  }

  getCapabilities() {
    return { sendsInfo: true, canReview: true, rules: 'shared' as const, memory: 'shared' as const };
  }

  async getModels(): Promise<ModelInfo[]> {
    const ids = await this.listModels().catch(() => [this.server.model]);
    return ids.map((id) => ({ id, name: id, capabilities: ['chat'] }));
  }

  async executeRequest(request: any, respond: EngineResponder): Promise<void> {
    const params = request.params || {};
    const sessionKey = String(params.sessionKey ?? params.key);
    switch (request.method) {
      case 'chat.send': {
        const runId = String(params.idempotencyKey || randomUUID());
        respond(true, { runId, status: 'started' });
        void this.turns.add(sessionKey, (isCancelled) => this.runTurn(sessionKey, runId, params, isCancelled));
        return;
      }
      case 'chat.abort':
        this.cancel(sessionKey);
        respond(true, { ok: true });
        return;
      case 'chat.history': {
        const messages = await this.conversation(sessionKey);
        respond(true, { sessionKey, messages: messages.slice(-(Number(params.limit) || MAX_TRANSCRIPT)).map(({ role, content }) => ({ role, content })) });
        return;
      }
      case 'chat.info': {
        const info: SessionInfo = {
          title: null, model: { id: this.server.model, name: this.server.model }, mode: null, options: [], commands: [], context: null, totalTokens: null, images: null, isOpen: true
        };
        respond(true, { sessionKey, engineId: this.id, info });
        return;
      }
      case 'sessions.reset':
        this.cancel(sessionKey);
        // In the queue, so that the reply which just stopped cannot save the chat again afterwards.
        await this.turns.add(sessionKey, async () => {
          await this.deps.chats.save(sessionKey, []);
          await this.deps.images.forget(sessionKey);
          this.chats.set(sessionKey, Promise.resolve([]));
        });
        respond(true, { ok: true });
        return;
      default:
        respond(false, undefined, { code: 'UNSUPPORTED', message: `Unknown method: ${this.name} has no ${request.method}` });
    }
  }

  // ---- Conversation --------------------------------------------------------

  private conversation(sessionKey: string): Promise<Message[]> {
    let chat = this.chats.get(sessionKey);
    if (!chat) {
      chat = this.read(sessionKey);
      this.chats.set(sessionKey, chat);
      chat.catch(() => { if (this.chats.get(sessionKey) === chat) this.chats.delete(sessionKey); });
    }
    return chat;
  }

  /** With its images, so that the model still sees what it was shown before a restart. */
  private async read(sessionKey: string): Promise<Message[]> {
    const messages: Message[] = await this.deps.chats.load(sessionKey);
    return Promise.all(messages.map(async (message) => {
      if (!message.imageFiles) return message;
      const urls = await Promise.all(message.imageFiles.map((name) => this.deps.images.read(sessionKey, name).catch((err) => {
        this.deps.debugLog(`[HTTP] ${this.id} could not read an image:`, err.message);
        return null;
      })));
      return { ...message, images: readImages({ attachments: urls.filter(Boolean).map((content) => ({ content })) }) };
    }));
  }

  private async keepImages(sessionKey: string, message: Message): Promise<void> {
    if (!message.images?.length || message.imageFiles) return;
    const names = await Promise.all(message.images.map(({ mimeType, data }) => this.deps.images.keep(sessionKey, `data:${mimeType};base64,${data}`).catch((err) => {
      this.deps.debugLog(`[HTTP] ${this.id} could not save an image:`, err.message);
      return null;
    })));
    message.imageFiles = names.filter((name) => name !== null);
  }

  private async remember(sessionKey: string, messages: Message[]): Promise<void> {
    const kept = messages.slice(-MAX_TRANSCRIPT);
    this.chats.set(sessionKey, Promise.resolve(kept));
    await Promise.all(kept.map((message) => this.keepImages(sessionKey, message)));
    // The reply is already on screen, so a full disk must not turn it into an error.
    await this.deps.chats.save(sessionKey, kept).catch((err) => this.deps.debugLog(`[HTTP] ${this.id} could not save a chat:`, err.message));
  }

  // ---- Turns ---------------------------------------------------------------

  private cancel(sessionKey: string): void {
    this.turns.cancel(sessionKey);
    this.replies.get(sessionKey)?.abort();
  }

  /** Never rejects: a failure is shown in the chat. */
  private async runTurn(sessionKey: string, runId: string, params: any, isCancelled: () => boolean): Promise<void> {
    let { turn, frames } = startTurn(runId, sessionKey);
    this.emit(frames);
    const stop = new AbortController();
    this.replies.set(sessionKey, stop);
    if (isCancelled()) stop.abort();

    const show = (sessionUpdate: string, text: string) => {
      ({ turn, frames } = translateUpdate(turn, { sessionUpdate, content: { type: 'text', text } }));
      this.emit(frames);
    };
    try {
      const question: Message = { role: 'user', content: String(params.message || ''), images: readImages(params) };
      const earlier = await this.conversation(sessionKey);
      let reply: Reply;
      try {
        stop.signal.throwIfAborted();
        await this.initialize();
        reply = await this.ask(await this.brief(sessionKey), [...earlier, question], stop.signal, show);
      } catch (err) {
        if (!stop.signal.aborted) throw err;
        reply = { stopReason: 'cancelled', usage: null, model: null };
      }
      // Saved first: once the interface sees the end, it may ask for the history.
      if (turn.text) await this.remember(sessionKey, [...earlier, question, { role: 'assistant', content: turn.text }]);
      const usage = reply.usage ? { usage: reply.usage, meta: { model: reply.model || this.server.model } } : {};
      this.emit(finishTurn(turn, reply.stopReason, usage));
    } catch (err) {
      this.emit(failTurn(turn, err.message));
      if (err instanceof Unreachable) this.disconnect();
    } finally {
      this.replies.delete(sessionKey);
    }
  }

  private async brief(sessionKey: string): Promise<string> {
    const { text, remarks } = await this.deps.brief?.({ readsFiles: false }) ?? { text: '', remarks: [] };
    const remark = remarks.join('\n');
    if (remark && this.told.get(sessionKey) !== remark) this.emit([noteFrame(sessionKey, remark)]);
    this.told.set(sessionKey, remark);
    return text;
  }

  private async ask(brief: string, messages: Message[], signal: AbortSignal, show: (kind: string, text: string) => void): Promise<Reply> {
    const response = await this.fetch('/chat/completions', {
      method: 'POST',
      signal,
      body: JSON.stringify({
        model: this.server.model,
        messages: [...(brief ? [{ role: 'system', content: brief }] : []), ...messages.map(toWire)],
        stream: true,
        stream_options: { include_usage: true }
      })
    });
    if (!response.ok) throw await this.refusal(response);
    return readReply(response, {
      onText: (text) => show('agent_message_chunk', text),
      onThinking: (text) => show('agent_thought_chunk', text)
    }).catch((err) => {
      if (signal.aborted) throw err;
      // What fetch throws when the connection drops. The reader's own errors are plain ones.
      if (err instanceof TypeError) throw new Unreachable(`The connection to ${this.name} was lost before the reply was complete.`);
      throw new Error(`${this.name}: ${this.withoutKey(err.message)}`);
    });
  }

  private emit(frames: ChatFrame[]): void {
    for (const frame of frames) this.deps.send('socket:data', frame);
  }

  // ---- Server --------------------------------------------------------------

  private disconnect(): void {
    if (!this.connected) return;
    this.connected = false;
    this.deps.send('socket:status', 'disconnected');
  }

  /** Asks the server. Rejects with a reason that the user can read. */
  async listModels(): Promise<string[]> {
    const response = await this.fetch('/models', { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
    if (!response.ok) throw await this.refusal(response);
    const list: any = await response.json().catch(() => null);
    if (!Array.isArray(list?.data)) throw new Error(`${this.name} did not answer like a model server. Check its address.`);
    return list.data.map((model: any) => model?.id).filter((id: unknown) => typeof id === 'string');
  }

  private async fetch(path: string, options: RequestInit): Promise<Response> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (this.server.apiKey) headers.Authorization = `Bearer ${this.server.apiKey}`;
    try {
      return await fetch(`${this.baseUrl}${path}`, { ...options, headers });
    } catch (err) {
      if (err.name === 'AbortError') throw err;
      this.deps.debugLog(`[HTTP] ${this.id} did not answer:`, err.cause?.code || err.message);
      throw new Unreachable(`DRAM could not reach ${this.name}. Check that it is running, then try again.`);
    }
  }

  /** The server's own words, because they name the missing model or the limit that was passed. */
  private async refusal(response: Response): Promise<Error> {
    const text = await response.text().catch(() => '');
    let said = '';
    try {
      const body = JSON.parse(text);
      said = body?.error?.message ?? body?.error ?? body?.detail ?? body?.message;
    } catch { /* not JSON, so there is only the status */ }
    const reason = typeof said === 'string' && said ? said : response.statusText;
    return new Error(this.withoutKey(`${this.name} refused the request (HTTP ${response.status}): ${reason}`).slice(0, 500));
  }

  private withoutKey(text: string): string {
    return this.server.apiKey ? text.replaceAll(this.server.apiKey, '[key]') : text;
  }
}

function toWire({ role, content, images }: Message) {
  if (!images?.length) return { role, content };
  return {
    role,
    content: [
      ...(content ? [{ type: 'text', text: content }] : []),
      ...images.map(({ mimeType, data }) => ({ type: 'image_url', image_url: { url: `data:${mimeType};base64,${data}` } }))
    ]
  };
}
