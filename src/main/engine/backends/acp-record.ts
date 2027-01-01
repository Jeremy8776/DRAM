/**
 * Reads the news of an ACP agent that is about something with an id of its own, and finds the reply it belongs to. Such
 * a thing can change long after the turn in which it began, so its news cannot simply go to the turn that runs now.
 *
 * Invariants:
 * - Something keeps its place in the chat, whatever comes later.
 * - News that is broken, or about something unknown that it does not start, changes nothing.
 * https://agentclientprotocol.com/protocol/v1/prompt-turn#session-compaction
 */
import { changePart, findPart } from '../../../shared/message-parts.js';
import type { LastingPart, MessagePart, PartChange, SummaryPart } from '../../../shared/types/message-parts.js';
import { shownText } from './acp-registry-format.js';
import { blockText } from './acp-translate.js';
import type { ChatFrame } from './acp-translate.js';

/** One reply of a chat. Its parts are changed in place. */
export interface Reply {
  runId?: string;
  parts?: MessagePart[];
}

/** The replies of one chat, and how to get one for something new. */
export interface ReplySource {
  /** The oldest first. */
  replies: Reply[];
  /** The reply that grows now. Null when nothing new may be shown. */
  current(): Reply | null;
}

const MAX_ERROR = 500;

type Reader = (update: any, known: LastingPart | undefined) => PartChange | null;

/** A field that is left out did not change, and null clears it. */
const patch = <Value, Known>(value: Value | null | undefined, known: Known, read: (value: Value) => Known, empty: Known): Known =>
  (value === undefined ? known : value === null ? empty : read(value));

const documentText = (blocks: unknown) => (Array.isArray(blocks) ? blocks : []).map(blockText).join('');

const readSummary: Reader = ({ compactionId: id, status, summary, error }, known: SummaryPart | undefined) => {
  if (typeof status !== 'string' || !status) return null;
  const why = patch(error, known?.error ?? '', (text) => shownText(text, MAX_ERROR), '');
  return { put: {
    type: 'summary', id, status: status.slice(0, 50),
    text: patch(summary, known?.text ?? '', documentText, ''),
    ...(why ? { error: why } : {}),
    ...(known?.shortened && summary === undefined ? { shortened: true } : {})
  } };
};

/** The first chunk can come before anything else is known. */
const readSummaryChunk: Reader = ({ compactionId: id, content }, known) => {
  const add = blockText(content);
  if (!add) return null;
  return known ? { type: 'summary', id, add } : { put: { type: 'summary', id, status: 'in_progress', text: add } };
};

const READERS: Record<string, { type: LastingPart['type']; idOf(update: any): unknown; read: Reader }> = {
  compaction_update: { type: 'summary', idOf: ({ compactionId }) => compactionId, read: readSummary },
  compaction_summary_chunk: { type: 'summary', idOf: ({ compactionId }) => compactionId, read: readSummaryChunk }
};

export const isRecordUpdate = (update: any): boolean => Object.hasOwn(READERS, String(update?.sessionUpdate));

/** Changes the reply that the news is about. Returns that reply with the change, or null when nothing changed. */
export function applyRecord(update: any, { replies, current }: ReplySource): { reply: Reply; change: PartChange } | null {
  const { type, idOf, read } = READERS[update.sessionUpdate];
  const id = idOf(update);
  if (typeof id !== 'string' || !id) return null;
  const home = replies.filter(({ parts }) => parts && findPart(parts, type, id)).at(-1);
  const change = read(update, home && findPart(home.parts!, type, id));
  const reply = change && (home ?? current());
  if (!change || !reply) return null;
  const before = reply.parts ?? [];
  reply.parts = changePart(before, change);
  return reply.parts === before ? null : { reply, change };
}

/** `isOver` keeps the interface from making a new message for a reply that it no longer has. */
export function recordFrame(sessionKey: string, { runId }: Reply, change: PartChange, isOver: boolean): ChatFrame {
  return { type: 'event', event: 'agent', payload: { sessionKey, runId, stream: 'record', isOver, data: change } };
}
