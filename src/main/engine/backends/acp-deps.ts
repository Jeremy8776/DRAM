/** What an ACP engine (`acp-backend.ts`) needs from the rest of DRAM. */
import type { TurnHooks } from '../../checks/turn-hooks.js';
import type { OpeningDeps } from './acp-opening.js';
import type { AgentMemory } from './agent-memory.js';

export interface AcpDeps extends OpeningDeps {
  send(channel: 'socket:data' | 'socket:status', data: unknown): void;
  /** An empty folder to start the program in. */
  getStartFolder(): Promise<string>;
  /** Remembers which agent session belongs to which chat, so that a chat survives a restart. */
  savedSessions: { get(sessionKey: string): string | null; ids(): string[]; set(sessionKey: string, sessionId: string | null): Promise<unknown> };
  /** The agent gave the chat a title. */
  nameChat(sessionKey: string, title: string): void;
  /** What the agent offered before. Without it, DRAM remembers until it quits. */
  memory?: AgentMemory;
  /** Hears when a turn begins and ends, and when the agent goes on after one. */
  turnRecorder?: TurnHooks;
  env: NodeJS.ProcessEnv;
  /** The user's own keys for this agent, for a program that is about to start. Never show or log these. */
  takeKeys?(): Record<string, string>;
  /** Takes the values of those keys out of what the agent says. */
  hideKeys?(text: string): string;
  version: string;
  cancelTimeoutMs?: number;
  lateQuietMs?: number;
}
