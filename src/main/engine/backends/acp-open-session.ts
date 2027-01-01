/**
 * Opens a chat in an ACP agent: the saved session again when the agent still has it, or else a new one.
 * What the agent may have in the chat is settled before (`acp-opening.ts`).
 */
import type { AgentInfo } from './acp-session-info.js';
import { readSetup } from './acp-session-info.js';
import type { RpcConnection } from './acp-rpc.js';
import { endReplay, startReplay } from './acp-session.js';
import type { Session } from './acp-session.js';
import type { Opening } from './acp-opening.js';
import { newUsage } from './acp-usage.js';

export const AUTH_REQUIRED = -32000;
const NOT_FOUND = -32002;
export const SESSION_TIMEOUT_MS = 120_000;

export interface OpenDeps {
  name: string;
  rpc: RpcConnection;
  capabilities: any;
  where: Opening;
  savedId: string | null;
  /** From here on, what the agent says about this session counts. */
  track(id: string, known: Partial<Session>): Session;
  forget(session: Session): void;
  setInfo(session: Session, info: AgentInfo): void;
  save(sessionId: string): Promise<unknown>;
  /** Shows a remark of DRAM's own in the chat. */
  tell(remark: string): void;
  debugLog(...args: any[]): void;
}

export async function openSession({ name, rpc, capabilities, where, savedId, ...deps }: OpenDeps): Promise<{ session: Session; isNew: boolean }> {
  // `session/load` replays the conversation, so it is better than `session/resume`.
  const canLoad = Boolean(capabilities.loadSession);
  const reopen = canLoad ? 'session/load' : capabilities.sessionCapabilities?.resume ? 'session/resume' : null;

  if (savedId && reopen) {
    const session = deps.track(savedId, { ...startReplay(), folder: where.cwd });
    try {
      const result = await rpc.request(reopen, { sessionId: savedId, ...where }, SESSION_TIMEOUT_MS);
      if (result) {
        deps.setInfo(session, readSetup(session.info, result));
        return { session, isNew: false };
      }
    } catch (err) {
      if (err.code !== NOT_FOUND) {
        deps.forget(session);
        if (err.code === AUTH_REQUIRED) throw err;
        throw new Error(`${name} could not reopen this chat: ${err.message}. Clear the chat to start again.`);
      }
    } finally {
      endReplay(session, canLoad);
    }
    deps.forget(session);
    deps.debugLog(`[ACP] ${name} no longer has the saved session, starting a new one`);
  }

  const result = await rpc.request('session/new', where, SESSION_TIMEOUT_MS);
  if (!result?.sessionId) throw new Error(`${name} did not start a session.`);
  const session = deps.track(result.sessionId, { isWhole: true, usage: newUsage(true), folder: where.cwd });
  deps.setInfo(session, readSetup(session.info, result));
  await deps.save(session.id);
  if (savedId) deps.tell(`${name} no longer remembers this chat. It starts again from here, and does not know what was said above.`);
  return { session, isNew: true };
}
