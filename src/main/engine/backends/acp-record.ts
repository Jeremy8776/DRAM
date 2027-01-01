/**
 * Reads the news of an ACP agent that is about something with an id of its own, and finds the reply it belongs to. Such
 * a thing can change long after the turn in which it began, so its news cannot simply go to the turn that runs now.
 *
 * Invariants:
 * - Something keeps its place in the chat, whatever comes later. Only a plan goes along: a reply shows the plan as it
 *   was when that reply ended, and a newer version is in the reply that brought it.
 * - News that is broken, or about something unknown that it does not start, changes nothing.
 * https://agentclientprotocol.com/protocol/v1/prompt-turn#session-compaction
 * https://agentclientprotocol.com/protocol/v1/agent-plan#plan-operations
 * https://agentclientprotocol.com/protocol/v1/prompt-turn#session-directed-messages
 */
import path from 'path';
import { changePart, findPart, isRow } from '../../../shared/message-parts.js';
import type { LastingPart, MailPart, MessagePart, PartChange, SummaryPart } from '../../../shared/types/message-parts.js';
import { shownText } from './acp-registry-format.js';
import { blockText, readEntries } from './acp-translate.js';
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
  /** The reply that grows now, if there is one. */
  live: Reply | null;
  /** Begins a reply for something that has no place yet. Null when nothing new may be shown. */
  begin(): Reply | null;
  /** The session that the news came from. */
  self: string;
  /** What to call the agent of a session. Empty for one that DRAM does not know. */
  nameOf(sessionId: string): string;
}

const MAX_ERROR = 500;

type Reader = (update: any, known: LastingPart | undefined, source: ReplySource) => PartChange | null;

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

const MAX_PATH = 1000;
type KnownPlan = Extract<LastingPart, { type: 'plan' }>;
const isWritten = (part: LastingPart | undefined) => part?.type === 'plan' && part.text !== undefined;

/** Each update is the whole plan, also when it turns from a list of steps into a written one. */
const readPlan: Reader = ({ plan }, known: KnownPlan | undefined) => {
  const { type, planId: id, entries, content, path: file } = plan;
  if (type === 'items') return Array.isArray(entries) ? { put: { type: 'plan', id, entries: readEntries(entries) } } : null;
  if (type !== 'markdown' || typeof content !== 'string') return null;
  const where = typeof file === 'string' && path.isAbsolute(file) ? shownText(file, MAX_PATH) : '';
  // Some agents send the same plan with each turn. One row for it is enough.
  if (known?.text === content && (known.path ?? '') === where && !known.isWithdrawn) return null;
  return { put: { type: 'plan', id, entries: [], text: content, ...(where ? { path: where } : {}) } };
};

/** A written plan stays as a record, and says that it no longer counts. */
const removePlan: Reader = (_update, known: KnownPlan | undefined) =>
  known ? { put: isWritten(known) ? { ...known, isWithdrawn: true } : { type: 'plan', id: known.id, entries: [] } } : null;

/** Who wrote and who reads can come later than the words. Without them it is a message from someone unknown. */
const readMail: Reader = ({ messageId: id, senderSessionId: from, recipientSessionId: to, content }, known: MailPart | undefined, { self, nameOf }) => {
  const isTo = from === self || (typeof to === 'string' && to !== self);
  const way = from === undefined && to === undefined && known ? known.way : isTo ? 'to' : 'from';
  const other = way === 'to' ? to : from;
  return { put: {
    type: 'mail', id, way,
    who: patch(other, known?.way === way ? known.who : '', (session) => nameOf(String(session)), ''),
    text: patch(content, known?.text ?? '', documentText, ''),
    ...(known?.shortened && content === undefined ? { shortened: true } : {})
  } };
};

const readMailChunk: Reader = ({ messageId: id, content }, known) => {
  const add = blockText(content);
  if (!add) return null;
  return known ? { type: 'mail', id, add } : { put: { type: 'mail', id, way: 'from', who: '', text: add } };
};

interface Kind {
  type: LastingPart['type'];
  idOf(update: any): unknown;
  read: Reader;
  /** A newer version goes to the reply that grows now. */
  follows?: true;
}

const READERS: Record<string, Kind> = {
  plan_update: { type: 'plan', idOf: ({ plan }) => plan?.planId, read: readPlan, follows: true },
  plan_removed: { type: 'plan', idOf: ({ planId }) => planId, read: removePlan },
  session_message: { type: 'mail', idOf: ({ messageId }) => messageId, read: readMail },
  session_message_chunk: { type: 'mail', idOf: ({ messageId }) => messageId, read: readMailChunk },
  compaction_update: { type: 'summary', idOf: ({ compactionId }) => compactionId, read: readSummary },
  compaction_summary_chunk: { type: 'summary', idOf: ({ compactionId }) => compactionId, read: readSummaryChunk }
};

export const isRecordUpdate = (update: any): boolean => Object.hasOwn(READERS, String(update?.sessionUpdate));

/** Changes the reply that the news is about. Returns that reply with the change, or null when nothing changed. */
export function applyRecord(update: any, source: ReplySource): { reply: Reply; change: PartChange } | null {
  const { replies, live, begin } = source;
  const { type, idOf, read, follows } = READERS[update.sessionUpdate];
  const id = idOf(update);
  if (typeof id !== 'string' || !id) return null;
  const home = replies.filter(({ parts }) => parts && findPart(parts, type, id)).at(-1);
  const change = read(update, home && findPart(home.parts!, type, id), source);
  if (!change) return null;
  // Steps alone are not worth a message, and neither is what agents say to each other.
  const isWorthy = !('put' in change) || isRow(change.put);
  const isPassed = follows && isWorthy && home !== replies.at(-1);
  const reply = (follows && live) || (isPassed ? null : home) || live || (isWorthy ? begin() : null);
  if (!reply) return null;
  const before = reply.parts ?? [];
  reply.parts = changePart(before, change);
  return reply.parts === before ? null : { reply, change };
}

/** `isOver` keeps the interface from making a new message for a reply that it no longer has. */
export function recordFrame(sessionKey: string, { runId }: Reply, change: PartChange, isOver: boolean): ChatFrame {
  return { type: 'event', event: 'agent', payload: { sessionKey, runId, stream: 'record', isOver, data: change } };
}
