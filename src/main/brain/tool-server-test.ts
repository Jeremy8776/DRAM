/**
 * Tests a tool server: starts it or calls its address, asks for the names of its tools, and ends.
 *
 * Invariants:
 * - No tool is used, and no agent and no model takes part.
 * - The program has stopped when the promise settles, whatever happened.
 * - The headers of a web server go to its own address only (tool-server-web.ts, tool-server-sse.ts).
 * - No error holds a key: what the server says goes through `hide` first.
 */
import { startProgram, stopProgram } from '../engine/backends/acp-process.js';
import { METHOD_NOT_FOUND, RpcConnection, RpcError } from '../engine/backends/acp-rpc.js';
import type { PermissionQuestion } from '../engine/backends/acp-permission.js';
import { openEvents } from './tool-server-sse.js';
import { brief, openAddress } from './tool-server-web.js';
import type { Line } from './tool-server-web.js';
import { isPlainKey } from './tool-servers.js';
import type { ReadyToolServer, ToolServers } from './tool-servers.js';

const MCP_VERSION = '2025-06-18';
/** The first start of a program from npm or a Python index downloads it. */
const TIMEOUT_MS = 90_000;
const MAX_PAGES = 20;

export interface ToolTestDeps {
  version: string;
  env: NodeJS.ProcessEnv;
  /** Where a program starts. */
  folder: string;
  hide(text: string): string;
  debugLog(...args: any[]): void;
  timeoutMs?: number;
}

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
  const line = { local: openProgram, http: openAddress, sse: openEvents }[transport](server, { ...deps, hide }, signal);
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
