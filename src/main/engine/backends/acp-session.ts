/** What DRAM keeps about one open ACP session, and what it sends in one. `acp-backend.ts` owns it. */
import { belowMessage, isCommand } from '../../brain/chat-brief.js';
import type { LateTurn } from './acp-late-turn.js';
import { NO_INFO } from './acp-session-info.js';
import type { AgentInfo, AskedOption } from './acp-session-info.js';
import type { Reply } from './acp-record.js';
import { Replay, toMessage } from './acp-replay.js';
import type { ToolCall, TranscriptMessage, TurnState } from './acp-translate.js';
import { newUsage } from './acp-usage.js';
import type { UsageLog } from './acp-usage.js';
import { readImages } from './chat-images.js';

export const MAX_TRANSCRIPT = 200;

export interface Session {
  id: string;
  /** DRAM's name for the chat. */
  key: string;
  folder: string;
  turn: TurnState | null;
  /** True from the moment that the user's message is handled until its turn ends. */
  isPreparing: boolean;
  /** Set by a cancel. Stops waiting for the agent if it does not stop by itself. */
  cancelTurn: (() => void) | null;
  /** True from a cancel until the turn ends. Nothing may be approved in between. */
  cancelling: boolean;
  questions: Set<AbortController>;
  transcript: TranscriptMessage[];
  /** False when the agent reopened the chat without telling us what was said before. */
  isWhole: boolean;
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
  usage: UsageLog;
  /** The options that the user set, in that order. */
  chosen: string[];
  /** False until the user's choices are set. The interface does not hear of the chat before that. */
  isReady: boolean;
  /** Why the next message must not go out, or empty. */
  problem: string;
  /** What the agent must still be told with the next message that is not a command, or empty. */
  brief: string;
}

export function newSession(id: string, key: string, known: Partial<Session>): Session {
  return {
    id, key, folder: '', turn: null, isPreparing: false, cancelTurn: null, cancelling: false, questions: new Set(), transcript: [], isWhole: false, replay: null,
    late: null, isMuted: true, lastTools: {}, info: NO_INFO, asked: null, usage: newUsage(false),
    chosen: [], isReady: false, problem: '', brief: '', ...known
  };
}

export const startReplay = (): Partial<Session> => ({ replay: new Replay() });

/** `isWhole` is false when the agent reopens a chat without sending again what was said. */
export function endReplay(session: Session, isWhole: boolean): void {
  session.transcript = isWhole && session.replay ? session.replay.messages : [];
  session.isWhole = isWhole;
  session.replay = null;
}

/** Every reply that news can still be about, the oldest first. */
export const repliesOf = ({ replay, transcript, late, turn }: Session): Reply[] =>
  (replay ? replay.replies : [...transcript, ...(late ? [late.turn] : []), ...(turn ? [turn] : [])]);

/** The reply that grows now. Work that goes on after a stop can keep one open, but what the agent says is not for it. */
export const liveReply = ({ replay, turn, late, isMuted }: Session): Reply | null => replay?.reply ?? turn ?? (isMuted ? null : late?.turn ?? null);

export const isOver = ({ turn, late }: Session, reply: Reply): boolean => reply !== turn && reply !== late?.turn;

export function remember(session: Session, role: 'user' | 'assistant', content: string, { parts, runId }: Reply = {}): void {
  const message = toMessage(role, content, parts, runId);
  if (role === 'assistant' && !content && !message.parts) return;
  session.transcript = [...session.transcript, message].slice(-MAX_TRANSCRIPT);
}

/** `brief` goes last, so that an agent which names a chat by its first words still does. */
export function buildPrompt(params: any, accepts: { image?: boolean }, agentName: string, brief = ''): any[] {
  const text = String(params.message || '');
  const images = readImages(params).map((image) => ({ type: 'image', ...image }));
  if (images.length > 0 && !accepts.image) throw new Error(`${agentName} cannot read images. Remove the image and send again.`);
  return [...(text ? [{ type: 'text', text }] : []), ...images, ...(brief && !isCommand(text) ? [{ type: 'text', text: belowMessage(brief) }] : [])];
}
