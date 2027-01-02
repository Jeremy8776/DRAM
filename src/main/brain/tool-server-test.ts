/**
 * Tests a tool server: starts it or calls its address, asks for the names of its tools, and ends.
 *
 * Invariants:
 * - No tool is used, and no agent and no model takes part.
 * - The program has stopped when the promise settles, whatever happened.
 * - The headers of a web server go to its own address only. A redirect is not followed.
 * - No error holds a key: what the server says goes through `hide` first.
 */
import { startProgram, stopProgram } from '../engine/backends/acp-process.js';
import { METHOD_NOT_FOUND, RpcConnection, RpcError } from '../engine/backends/acp-rpc.js';
import { streamLines } from '../engine/backends/stream-lines.js';
import type { PermissionQuestion } from '../engine/backends/acp-permission.js';
import { isPlainKey } from './tool-servers.js';
import type { ReadyToolServer, ToolServers } from './tool-servers.js';

const MCP_VERSION = '2025-06-18';
/** The first start of a program from npm or a Python index downloads it. */
const TIMEOUT_MS = 90_000;
const MAX_PAGES = 20;
const MAX_ANSWER = 5_000_000;

export interface ToolTestDeps {
  version: string;
  env: NodeJS.ProcessEnv;
  /** Where a program starts. */
  folder: string;
  hide(text: string): string;
  debugLog(...args: any[]): void;
  timeoutMs?: number;
}

interface Line {
  request(method: string, params: unknown): Promise<any>;
  notify(method: string): Promise<void>;
  /** From now on, this version is the one both sides use. */
  setVersion(version: string): void;
  close(): Promise<void>;
}

const brief = (text: string): string => text.trim().split('\n').pop()!.trim().slice(0, 300);

function openProgram({ name, target, args, values }: ReadyToolServer, { env, folder, hide, debugLog }: ToolTestDeps, signal: AbortSignal): Line {
  const child = startProgram(target, args, folder, { ...env, ...values });
  let errors = '';
  child.stderr.on('data', (chunk) => { errors = `${errors}${chunk}`.slice(-2000); });
  const rpc = new RpcConnection(child.stdout, child.stdin, {
    onRequest: async (method) => {
      if (method === 'ping') return {};
      throw new RpcError(METHOD_NOT_FOUND, `DRAM does not support ${method}`);
    },
    onNotification: () => { },
    hide,
    debugLog
  });
  const end = (reason: string) => {
    const detail = brief(hide(errors));
    rpc.close(new Error(`${name} ${reason}${detail ? `: ${detail}` : '.'}`));
  };
  child.on('error', (err) => end(`could not start (${err.message})`));
  child.on('close', (code) => end(`stopped before it answered (code ${code})`));
  const stop = () => rpc.close(signal.reason);
  signal.addEventListener('abort', stop, { once: true });
  return {
    request: (method, params) => rpc.request(method, params),
    notify: async (method) => rpc.notify(method, {}),
    setVersion: () => { },
    async close() {
      signal.removeEventListener('abort', stop);
      rpc.close(new Error('The test is over.'));
      await stopProgram(child);
    }
  };
}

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

function parse(text: string): any {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function openAddress({ name, target, values }: ReadyToolServer, { hide }: ToolTestDeps, signal: AbortSignal): Line {
  let nextId = 1;
  const own: Record<string, string> = {};
  const call = async (method: 'POST' | 'DELETE', body?: unknown): Promise<Response> => {
    const headers = new Headers(values);
    headers.set('Accept', 'application/json, text/event-stream');
    headers.set('Content-Type', 'application/json');
    for (const [header, value] of Object.entries(own)) headers.set(header, value);
    const response = await fetch(target, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual', signal }).catch((err) => {
      if (signal.aborted) throw signal.reason;
      throw new Error(`DRAM could not reach ${name} (${hide(String(err.cause?.code || err.message))}).`);
    });
    if (response.ok) return response;
    await response.body?.cancel();
    if (response.status >= 300 && response.status < 400) throw new Error(`${name} sends DRAM on to another address. Write that address in the list if you trust it.`);
    if (response.status === 401 || response.status === 403) throw new Error(`${name} did not accept DRAM (${response.status}). Check its key.`);
    throw new Error(`${name} answered with an error (${response.status}). Check its address.`);
  };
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
      if (answer?.error) throw new Error(`${name}: ${brief(hide(String(answer.error.message || 'Unknown error')))}`);
      if (!answer || answer.result === undefined) throw new Error(`${name} did not answer like a tool server. Check its address.`);
      return answer.result;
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

/** The names of its tools. Rejects with a reason that the user can read. */
export async function testToolServer(server: ReadyToolServer, deps: ToolTestDeps, stopped: AbortSignal): Promise<string[]> {
  stopped.throwIfAborted();
  const { name, transport, values } = server;
  const keys = Object.entries(values).filter(([key, value]) => value && isPlainKey(key, value)).map(([, value]) => value);
  const hide = (text: string) => keys.reduce((rest, key) => rest.replaceAll(key, '(secret)'), deps.hide(text));
  const timeoutMs = deps.timeoutMs ?? TIMEOUT_MS;
  const late = new AbortController();
  const timer = setTimeout(() => late.abort(new Error(`${name} gave no answer in ${Math.round(timeoutMs / 1000)} seconds.`)), timeoutMs);
  const signal = AbortSignal.any([stopped, late.signal]);
  const line = (transport === 'local' ? openProgram : openAddress)(server, { ...deps, hide }, signal);
  try {
    const hello = await line.request('initialize', { protocolVersion: MCP_VERSION, capabilities: {}, clientInfo: { name: 'dram-desktop', title: 'DRAM', version: deps.version } });
    if (typeof hello?.protocolVersion !== 'string') throw new Error(`${name} did not answer like a tool server.`);
    line.setVersion(hello.protocolVersion);
    await line.notify('notifications/initialized');
    const tools: string[] = [];
    if (!hello.capabilities?.tools) return tools;
    let cursor: unknown;
    for (let page = 0; page < MAX_PAGES; page++) {
      const list = await line.request('tools/list', cursor === undefined ? {} : { cursor });
      if (!Array.isArray(list?.tools)) throw new Error(`${name} did not say which tools it has.`);
      tools.push(...list.tools.map((tool: any) => tool?.name).filter((each: unknown) => typeof each === 'string'));
      cursor = list.nextCursor;
      if (typeof cursor !== 'string') break;
    }
    return tools;
  } finally {
    clearTimeout(timer);
    await line.close();
  }
}

/** The tests that run now, one for each server. */
export class ToolTests {
  private running = new Map<string, AbortController>();
  private servers: Pick<ToolServers, 'readyForTest'>;
  private ask: (question: PermissionQuestion, signal: AbortSignal) => Promise<string | null>;
  private deps: ToolTestDeps;

  constructor(servers: Pick<ToolServers, 'readyForTest'>, ask: ToolTests['ask'], deps: ToolTestDeps) {
    this.servers = servers;
    this.ask = ask;
    this.deps = deps;
  }

  /** Null when the user did not want it, or stopped it. */
  async run(name: string): Promise<string[] | null> {
    if (this.running.has(name)) throw new Error(`DRAM is testing "${name}" already.`);
    const test = new AbortController();
    const { signal } = test;
    this.running.set(name, test);
    try {
      const server = await this.servers.readyForTest(name, (question) => this.ask(question, signal).catch(() => null), signal);
      return server && await testToolServer(server, this.deps, signal);
    } catch (err) {
      if (signal.aborted) return null;
      throw err;
    } finally {
      this.running.delete(name);
    }
  }

  stop(name: string): void {
    this.running.get(name)?.abort(new Error('The test was stopped.'));
  }

  /** For when DRAM closes. */
  stopAll(): void {
    for (const name of this.running.keys()) this.stop(name);
  }
}
