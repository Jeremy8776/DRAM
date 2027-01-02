/**
 * Talks to a tool server on the web for a test (tool-server-test.ts), in the way of today: one address, and an answer to
 * each message.
 *
 * Invariant: the headers can hold a key, so they go to this address only. A redirect is not followed.
 */
import { streamLines } from '../engine/backends/stream-lines.js';
import type { ToolTestDeps } from './tool-server-test.js';
import type { ReadyToolServer } from './tool-servers.js';

export const MAX_ANSWER = 5_000_000;

/** The way to one tool server, while it is tested. */
export interface Line {
  request(method: string, params: unknown): Promise<any>;
  notify(method: string): Promise<void>;
  /** From now on, this version is the one both sides use. */
  setVersion(version: string): void;
  close(): Promise<void>;
}

export const brief = (text: string): string => text.trim().split('\n').pop()!.trim().slice(0, 300);

/** The answer with this id, from plain JSON or from a stream of events. */
async function readAnswer(response: Response, id: number): Promise<any> {
  if (!response.body) return null;
  const isStream = /^text\/event-stream\b/i.test(response.headers.get('content-type') ?? '');
  let size = 0;
  let text = '';
  // Each message of a tool server is one `data:` line, because JSON without line breaks is what they send.
  for await (const line of streamLines(response.body as unknown as AsyncIterable<Uint8Array>)) {
    size += line.length;
    if (size > MAX_ANSWER) throw new Error('its answer is too long.');
    if (!isStream) text += `${line}\n`;
    else if (line.startsWith('data:')) {
      const message = parse(line.slice(5));
      if (message?.id === id && message.method === undefined) return message;
    }
  }
  return isStream ? null : parse(text);
}

export function parse(text: string): any {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** One request to the server itself. Rejects with a reason that the user can read. */
export async function reach({ name, target, values }: Pick<ReadyToolServer, 'name' | 'target' | 'values'>, { method, body, accept }: { method: 'GET' | 'POST' | 'DELETE'; body?: unknown; accept: string }, hide: (text: string) => string, signal: AbortSignal): Promise<Response> {
  const headers = new Headers(values);
  headers.set('Accept', accept);
  if (method !== 'GET') headers.set('Content-Type', 'application/json');
  const response = await fetch(target, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual', signal }).catch((err) => {
    if (signal.aborted) throw signal.reason;
    throw new Error(`DRAM could not reach ${name} (${hide(String(err.cause?.code || err.message))}).`);
  });
  if (response.ok) return response;
  await response.body?.cancel();
  if (response.status >= 300 && response.status < 400) throw new Error(`${name} sends DRAM on to another address. Write that address in the list if you trust it.`);
  if (response.status === 401 || response.status === 403) throw new Error(`${name} did not accept DRAM (${response.status}). Check its key.`);
  throw new Error(`${name} answered with an error (${response.status}). Check its address.`);
}

export function resultOf(name: string, answer: any, hide: (text: string) => string): any {
  if (answer?.error) throw new Error(`${name}: ${brief(hide(String(answer.error.message || 'Unknown error')))}`);
  if (!answer || answer.result === undefined) throw new Error(`${name} did not answer like a tool server. Check its address.`);
  return answer.result;
}

export function openAddress({ name, target, values }: ReadyToolServer, { hide }: ToolTestDeps, signal: AbortSignal): Line {
  let nextId = 1;
  const own: Record<string, string> = {};
  const call = (method: 'POST' | 'DELETE', body?: unknown) => reach({ name, target, values: { ...values, ...own } }, { method, body, accept: 'application/json, text/event-stream' }, hide, signal);
  return {
    async request(method, params) {
      const id = nextId++;
      const response = await call('POST', { jsonrpc: '2.0', id, method, params });
      const session = response.headers.get('mcp-session-id');
      if (session) own['Mcp-Session-Id'] = session;
      const answer = await readAnswer(response, id).catch((err) => {
        if (signal.aborted) throw signal.reason;
        throw new Error(`${name} did not finish its answer: ${hide(err.message)}`);
      });
      return resultOf(name, answer, hide);
    },
    async notify(method) {
      await (await call('POST', { jsonrpc: '2.0', method })).body?.cancel();
    },
    setVersion: (version) => { own['MCP-Protocol-Version'] = version; },
    async close() {
      // Some servers keep a session until they are told. Others do not allow this, which is fine.
      if (own['Mcp-Session-Id'] && !signal.aborted) await call('DELETE').then((response) => response.body?.cancel(), () => { });
    }
  };
}
