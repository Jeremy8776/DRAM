/**
 * JSON-RPC 2.0 over a pair of streams, one message per line, as ACP's stdio transport defines it.
 *
 * Invariants:
 * - Messages are handled in the order they arrive, so every update sent before a reply is seen first.
 * - Closing rejects every open request and aborts every question the other side is waiting on.
 */
import type { Writable } from 'stream';
import { hideIn } from '../../hide-in.js';
import { streamLines } from './stream-lines.js';

export class RpcError extends Error {
  code: number;

  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

/** The other side said nothing in time. */
export class RpcTimeout extends Error { }

export const METHOD_NOT_FOUND = -32601;
const INTERNAL_ERROR = -32603;

export interface RpcHandlers {
  onRequest(method: string, params: any, signal: AbortSignal): Promise<any>;
  onNotification(method: string, params: any): void;
  /** Takes out of every message from the agent what nobody should read. */
  hide(text: string): string;
  debugLog(...args: any[]): void;
}

interface OpenRequest {
  resolve(value: any): void;
  reject(err: Error): void;
  timer?: NodeJS.Timeout;
}

export class RpcConnection {
  private nextId = 1;
  private open = new Map<number, OpenRequest>();
  private answering = new Map<string | number, AbortController>();
  private closedBy: Error | null = null;
  private output: Writable;
  private handlers: RpcHandlers;

  constructor(input: AsyncIterable<Uint8Array>, output: Writable, handlers: RpcHandlers) {
    this.output = output;
    this.handlers = handlers;
    output.on('error', (err) => this.close(err));
    this.read(input).catch((err) => this.close(err));
  }

  /** No `timeoutMs` means wait for as long as the connection is open. */
  request(method: string, params: any, timeoutMs?: number): Promise<any> {
    if (this.closedBy) return Promise.reject(this.closedBy);
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const entry: OpenRequest = { resolve, reject };
      if (timeoutMs) {
        entry.timer = setTimeout(() => {
          this.open.delete(id);
          reject(new RpcTimeout(`No answer to ${method} after ${Math.round(timeoutMs / 1000)} seconds`));
        }, timeoutMs);
      }
      this.open.set(id, entry);
      this.write({ id, method, params });
    });
  }

  notify(method: string, params: any): void {
    this.write({ method, params });
  }

  close(reason: Error): void {
    if (this.closedBy) return;
    this.closedBy = reason;
    for (const { reject, timer } of this.open.values()) {
      clearTimeout(timer);
      reject(reason);
    }
    this.open.clear();
    for (const controller of this.answering.values()) controller.abort();
    this.answering.clear();
  }

  private write(message: Record<string, any>): void {
    if (this.closedBy || this.output.destroyed) return;
    this.output.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  }

  private async read(input: AsyncIterable<Uint8Array>): Promise<void> {
    for await (const line of streamLines(input)) {
      let message: any;
      try {
        message = JSON.parse(line);
      } catch {
        // The content could be private, so only its size is logged.
        this.handlers.debugLog(`[ACP] Ignored ${line.length} characters that are not JSON`);
        continue;
      }
      if (message && typeof message === 'object') this.receive(hideIn(message, this.handlers.hide));
    }
  }

  private receive(message: any): void {
    if (typeof message.method !== 'string') {
      this.settle(message);
    } else if (message.id !== undefined && message.id !== null) {
      void this.answer(message);
    } else if (message.method === '$/cancel_request') {
      this.answering.get(message.params?.requestId)?.abort();
    } else {
      try {
        this.handlers.onNotification(message.method, message.params);
      } catch (err) {
        this.handlers.debugLog(`[ACP] Could not handle ${message.method}:`, err.message);
      }
    }
  }

  private settle(message: any): void {
    const entry = this.open.get(message.id);
    if (!entry) return;
    this.open.delete(message.id);
    clearTimeout(entry.timer);
    if (message.error) {
      entry.reject(new RpcError(Number(message.error.code) || INTERNAL_ERROR, String(message.error.message || 'Unknown error')));
    } else {
      entry.resolve(message.result);
    }
  }

  private async answer({ id, method, params }: any): Promise<void> {
    const controller = new AbortController();
    this.answering.set(id, controller);
    try {
      this.write({ id, result: await this.handlers.onRequest(method, params, controller.signal) });
    } catch (err) {
      this.write({ id, error: { code: err instanceof RpcError ? err.code : INTERNAL_ERROR, message: err.message } });
    } finally {
      this.answering.delete(id);
    }
  }
}
