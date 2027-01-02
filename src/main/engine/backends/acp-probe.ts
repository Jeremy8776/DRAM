/**
 * Tests an agent: starts it, reads what it says about itself, and stops it. In the same way it lets the user sign in.
 *
 * Invariants:
 * - No prompt is sent and no session is opened, so a test costs nothing and shows the agent no folder.
 * - The program has stopped when the promise settles, whatever happened.
 * - A sign-in is between the agent and the user, mostly in the browser. DRAM sees no password and no key.
 */
import type { AgentReport } from '../../../shared/types/agents.js';
import { connectAgent } from './acp-connect.js';
import type { AgentProgram } from './acp-connect.js';
import { stopProgram } from './acp-process.js';
import { readReport, readSignInWays } from './acp-report.js';
import { METHOD_NOT_FOUND, RpcError } from './acp-rpc.js';

const AUTH_TIMEOUT_MS = 10_000;
/** The user needs time for a page in the browser. */
const SIGN_IN_TIMEOUT_MS = 10 * 60_000;

export interface ProbeDeps {
  version: string;
  debugLog(...args: any[]): void;
  signal?: AbortSignal;
  timeoutMs?: number;
  /** The id of a way to sign in, to use before the report is made. */
  signInWith?: string;
}

export async function probeAgent(program: AgentProgram, { version, debugLog, signal, timeoutMs, signInWith }: ProbeDeps): Promise<AgentReport> {
  signal?.throwIfAborted();
  const { child, rpc, hello } = connectAgent(program, {
    version, timeoutMs, debugLog,
    onRequest: async (method) => { throw new RpcError(METHOD_NOT_FOUND, `DRAM does not support ${method}`); },
    onNotification: () => { },
    onEnd: () => { },
    hide: (text) => text
  });
  const stop = () => rpc.close(new Error(signInWith === undefined ? 'The test was stopped.' : 'The sign-in was stopped.'));
  signal?.addEventListener('abort', stop, { once: true });
  try {
    const answer = await hello;
    if (signInWith !== undefined) {
      if (!readSignInWays(answer.authMethods).some(({ id }) => id === signInWith)) throw new Error(`${program.name} does not offer this way to sign in any more. Test it again.`);
      await rpc.request('authenticate', { methodId: signInWith }, SIGN_IN_TIMEOUT_MS);
      signal?.throwIfAborted();
    }
    let authState: unknown = null;
    if (answer.agentCapabilities?.auth?.status) {
      // Only the state is kept. The answer also names the user's accounts, which are nobody's business here.
      authState = await rpc.request('auth/status', {}, AUTH_TIMEOUT_MS).then((status) => status?.state, (err) => {
        debugLog(`[ACP] ${program.name} did not say whether it needs a sign-in:`, err.message);
        return null;
      });
      signal?.throwIfAborted();
    }
    const report = readReport(answer, authState, new Date());
    // One that cannot be asked said yes to the sign-in itself.
    return signInWith !== undefined && report.needsSignIn === null ? { ...report, needsSignIn: false } : report;
  } finally {
    signal?.removeEventListener('abort', stop);
    rpc.close(new Error('The test is over.'));
    await stopProgram(child);
  }
}
