/**
 * Tests an agent: starts it, reads what it says about itself, and stops it.
 *
 * Invariants:
 * - No prompt is sent and no session is opened, so a test costs nothing and shows the agent no folder.
 * - The program has stopped when the promise settles, whatever happened.
 */
import type { AgentReport } from '../../../shared/types/agents.js';
import { connectAgent } from './acp-connect.js';
import type { AgentProgram } from './acp-connect.js';
import { stopProgram } from './acp-process.js';
import { readReport } from './acp-report.js';
import { METHOD_NOT_FOUND, RpcError } from './acp-rpc.js';

const AUTH_TIMEOUT_MS = 10_000;

export interface ProbeDeps {
  version: string;
  debugLog(...args: any[]): void;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export async function probeAgent(program: AgentProgram, { version, debugLog, signal, timeoutMs }: ProbeDeps): Promise<AgentReport> {
  signal?.throwIfAborted();
  const { child, rpc, hello } = connectAgent(program, {
    version, timeoutMs, debugLog,
    onRequest: async (method) => { throw new RpcError(METHOD_NOT_FOUND, `DRAM does not support ${method}`); },
    onNotification: () => { },
    onEnd: () => { },
    hide: (text) => text
  });
  const stop = () => rpc.close(new Error('The test was stopped.'));
  signal?.addEventListener('abort', stop, { once: true });
  try {
    const answer = await hello;
    let authState: unknown = null;
    if (answer.agentCapabilities?.auth?.status) {
      // Only the state is kept. The answer also names the user's accounts, which are nobody's business here.
      authState = await rpc.request('auth/status', {}, AUTH_TIMEOUT_MS).then((status) => status?.state, (err) => {
        debugLog(`[ACP] ${program.name} did not say whether it needs a sign-in:`, err.message);
        return null;
      });
      signal?.throwIfAborted();
    }
    return readReport(answer, authState, new Date());
  } finally {
    signal?.removeEventListener('abort', stop);
    rpc.close(new Error('The test is over.'));
    await stopProgram(child);
  }
}
