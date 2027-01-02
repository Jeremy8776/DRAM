/**
 * Talks to a tool server over SSE, the older way, for a test (tool-server-test.ts). One connection stays open and brings
 * every answer. The server says on it to which address the messages go.
 * https://modelcontextprotocol.io/specification/2024-11-05/basic/transports#http-with-sse
 *
 * Invariants:
 * - The address for messages must be on the same server, because the headers, which can hold a key, go there too.
 * - Nothing waits for ever: when the connection ends, so does each request.
 */
import { streamLines } from '../engine/backends/stream-lines.js';
import type { ToolTestDeps } from './tool-server-test.js';
import { MAX_ANSWER, parse, reach, resultOf } from './tool-server-web.js';
import type { Line } from './tool-server-web.js';
import type { ReadyToolServer } from './tool-servers.js';

interface Waiting {
  resolve(answer: any): void;
  reject(err: Error): void;
}

/** The address in the server's first event. It is often only the path. */
function placeOf(name: string, text: string, target: string): string {
  const place = URL.parse(text.trim(), target);
  if (!place) throw new Error(`${name} did not say where to send messages. Check its address.`);
  if (place.origin !== new URL(target).origin) throw new Error(`${name} sends DRAM on to another address. Write that address in the list if you trust it.`);
  return place.href;
}

export function openEvents({ name, target, values }: ReadyToolServer, { hide }: ToolTestDeps, signal: AbortSignal): Line {
  const ended = new AbortController();
  const all = AbortSignal.any([signal, ended.signal]);
  const waiting = new Map<number, Waiting>();
  let setPlace: Waiting;
  const place = new Promise<string>((resolve, reject) => { setPlace = { resolve, reject }; });
  // It can fail before the first request asks for it.
  place.catch(() => { });
  let failure: Error | null = null;
  let nextId = 1;

  const fail = (err: Error) => {
    failure ??= signal.aborted ? signal.reason : err;
    setPlace.reject(failure!);
    for (const { reject } of waiting.values()) reject(failure!);
    waiting.clear();
  };
  const take = (event: string, data: string) => {
    if (event === 'endpoint') return setPlace.resolve(placeOf(name, data, target));
    const message = parse(data);
    if (message?.method !== undefined || !waiting.has(message?.id)) return;
    waiting.get(message.id)!.resolve(message);
    waiting.delete(message.id);
  };
  const listen = async () => {
    const response = await reach({ name, target, values }, { method: 'GET', accept: 'text/event-stream' }, hide, all);
    if (!/^text\/event-stream\b/i.test(response.headers.get('content-type') ?? '') || !response.body) {
      await response.body?.cancel();
      throw new Error(`${name} did not answer like a tool server over SSE. Check its address.`);
    }
    let size = 0;
    let event = 'message';
    for await (const line of streamLines(response.body as unknown as AsyncIterable<Uint8Array>)) {
      size += line.length;
      if (size > MAX_ANSWER) throw new Error(`${name} did not finish its answer: its answer is too long.`);
      if (line.startsWith('event:')) event = line.slice(6).trim();
      if (!line.startsWith('data:')) continue;
      take(event, line.slice(5));
      // Each message is one line of data, because JSON without line breaks is what they send.
      event = 'message';
    }
    throw new Error(`${name} closed the connection before it answered.`);
  };
  listen().catch(fail);

  const post = async (body: unknown) => {
    const response = await reach({ name, target: await place, values }, { method: 'POST', body, accept: 'application/json' }, hide, all);
    await response.body?.cancel();
  };
  return {
    async request(method, params) {
      if (failure) throw failure;
      const id = nextId++;
      const answer = new Promise<any>((resolve, reject) => waiting.set(id, { resolve, reject }));
      // The answer can fail first, and then nobody waits for it any more.
      answer.catch(() => { });
      await post({ jsonrpc: '2.0', id, method, params });
      return resultOf(name, await answer, hide);
    },
    notify: (method) => post({ jsonrpc: '2.0', method }),
    setVersion: () => { },
    async close() { ended.abort(new Error('The test is over.')); }
  };
}
