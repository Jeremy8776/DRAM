/**
 * Starts an agent's program and says hello to it. A chat and a test both begin here, so an agent that passes
 * its test starts in the same way later. No prompt is sent and no session is opened.
 *
 * ACP v2 ends a turn with a `state_update` instead of the prompt's reply, and replaces `session/load` with
 * `session/resume`. This asks for v1 and refuses anything else.
 */
import type { ChildProcessWithoutNullStreams } from 'child_process';
import { startProgram, stopProgram } from './acp-process.js';
import { RpcConnection, RpcTimeout } from './acp-rpc.js';
import type { RpcHandlers } from './acp-rpc.js';

const PROTOCOL_VERSION = 1;
const START_TIMEOUT_MS = 60_000;

/** DRAM gives the agent no files and no terminal of its own. The rest says which news DRAM can show. */
const CLIENT_CAPABILITIES = {
  fs: { readTextFile: false, writeTextFile: false },
  terminal: false,
  session: { configOptions: { boolean: {} }, tokenUsage: {} }
};

export interface AgentProgram {
  name: string;
  /** Full path. */
  file: string;
  args: string[];
  /** The folder to start in. */
  folder: string;
  env: NodeJS.ProcessEnv;
}

export interface ConnectDeps extends RpcHandlers {
  version: string;
  timeoutMs?: number;
  /** The program ended, whatever the reason. Can be called twice. */
  onEnd(error: Error): void;
}

export interface AgentConnection {
  child: ChildProcessWithoutNullStreams;
  rpc: RpcConnection;
  /** The agent's answer to `initialize`. When it rejects, the program has been stopped. */
  hello: Promise<any>;
}

export function connectAgent({ name, file, args, folder, env }: AgentProgram, { version, timeoutMs, onEnd, ...handlers }: ConnectDeps): AgentConnection {
  const child = startProgram(file, args, folder, env);
  let errors = '';
  child.stderr.on('data', (chunk) => { errors = `${errors}${chunk}`.slice(-2000); });

  const rpc = new RpcConnection(child.stdout, child.stdin, handlers);
  const end = (reason: string) => {
    const detail = handlers.hide(errors).trim().split('\n').pop()?.trim().slice(0, 300);
    const error = new Error(`${name} ${reason}${detail ? `: ${detail}` : '.'}`);
    rpc.close(error);
    onEnd(error);
  };
  child.on('error', (err) => end(`could not start (${err.message})`));
  // `close` comes after all output is read, so a last reply is not lost.
  child.on('close', (code) => end(`stopped unexpectedly (code ${code})`));

  const timeout = timeoutMs ?? START_TIMEOUT_MS;
  const sayHello = async () => {
    try {
      const hello = await rpc.request('initialize', {
        protocolVersion: PROTOCOL_VERSION,
        clientCapabilities: CLIENT_CAPABILITIES,
        clientInfo: { name: 'dram-desktop', title: 'DRAM', version }
      }, timeout);
      if (hello?.protocolVersion !== PROTOCOL_VERSION) {
        throw new Error(`${name} uses ACP version ${hello?.protocolVersion}. DRAM supports version ${PROTOCOL_VERSION}.`);
      }
      return hello;
    } catch (err) {
      rpc.close(err);
      await stopProgram(child);
      if (!(err instanceof RpcTimeout)) throw err;
      throw new Error(`${name} started but gave no answer in ${Math.round(timeout / 1000)} seconds. It may not speak ACP, or it needs other arguments.`);
    }
  };
  return { child, rpc, hello: sayHello() };
}
