/** What DRAM keeps about one open ACP session, and what it sends in one. Only `acp-backend.ts` uses it. */
import type { LateTurn } from './acp-late-turn.js';
import { NO_INFO } from './acp-session-info.js';
import type { AgentInfo, AskedOption } from './acp-session-info.js';
import { Replay, toMessage } from './acp-replay.js';
import type { ToolCall, TranscriptMessage, TurnState, TurnUsage } from './acp-translate.js';
import { readImages } from './chat-images.js';

export const MAX_TRANSCRIPT = 200;

export interface Session {
  id: string;
  /** DRAM's name for the chat. */
  key: string;
  turn: TurnState | null;
  /** Set by a cancel. Stops waiting for the agent if it does not stop by itself. */
  cancelTurn: (() => void) | null;
  /** True from a cancel until the turn ends. Nothing may be approved in between. */
  cancelling: boolean;
  questions: Set<AbortController>;
  /** Null when the agent reopened the chat without telling us what was said. */
  transcript: TranscriptMessage[] | null;
  /** Collects what the agent sends again while it reopens a saved session. Null at any other time. */
  replay: Replay | null;
  /** What the agent does after its turn ended. */
  late: LateTurn | null;
  /**
   * True when nothing is shown outside a turn: before the first one, because it can be the rest of a replay,
   * and after a cancel, because the user stopped it.
   */
  isMuted: boolean;
  lastTools: Record<string, ToolCall>;
  info: AgentInfo;
  /** The option that the user is changing now, so that the agent's own changes can be told apart. */
  asked: AskedOption | null;
  /** Running totals. Null until known, so that old usage is never counted as new. */
  usage: TurnUsage | null;
  cost: number | null;
}

export function newSession(id: string, key: string, known: Partial<Session>): Session {
  return {
    id, key, turn: null, cancelTurn: null, cancelling: false, questions: new Set(), transcript: null, replay: null,
    late: null, isMuted: true, lastTools: {}, info: NO_INFO, asked: null, usage: null, cost: null, ...known
  };
}

export const startReplay = (): Partial<Session> => ({ replay: new Replay() });

/** `isWhole` is false when the agent reopens a chat without sending again what was said. */
export function endReplay(session: Session, isWhole: boolean): void {
  session.transcript = isWhole && session.replay ? session.replay.messages : null;
  session.replay = null;
}

export function remember(session: Session, role: 'user' | 'assistant', content: string, parts?: TranscriptMessage['parts']): void {
  const message = toMessage(role, content, parts);
  if (!session.transcript || (role === 'assistant' && !content && !message.parts)) return;
  session.transcript = [...session.transcript, message].slice(-MAX_TRANSCRIPT);
}

export function buildPrompt(params: any, accepts: { image?: boolean }, agentName: string): any[] {
  const text = String(params.message || '');
  const images = readImages(params).map((image) => ({ type: 'image', ...image }));
  if (images.length > 0 && !accepts.image) throw new Error(`${agentName} cannot read images. Remove the image and send again.`);
  return [...(text ? [{ type: 'text', text }] : []), ...images];
}
