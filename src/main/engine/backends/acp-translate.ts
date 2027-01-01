/**
 * Turns ACP (Agent Client Protocol, v1) session updates into the chat and agent events DRAM's
 * interface already understands. Pure: no I/O, no clock, and the input state is never changed.
 *
 * Invariants:
 * - Every turn ends with exactly one `chat` event whose state is `final` or `error`.
 * - Unknown update kinds produce nothing, so a newer agent cannot break the chat.
 */

import { addText, addThought, addTool, cutReport, readLocations, readToolData, setPlan } from '../../../shared/message-parts.js';
import type { MessagePart } from '../../../shared/types/message-parts.js';

/** One message on `socket:data`, as chat-handler.ts reads it. */
export interface ChatFrame {
  type: 'event';
  event: 'chat' | 'agent' | 'session';
  payload: Record<string, any>;
}

export interface ToolCall {
  toolCallId: string;
  title?: string;
  name?: string;
  kind?: string;
  status?: string;
  content?: any[];
  locations?: { path: string; line?: number }[];
  rawInput?: any;
  rawOutput?: any;
}

export interface TurnState {
  runId: string;
  sessionKey: string;
  /** Everything the agent has said in this turn. */
  text: string;
  messageId: string | null;
  /** Where the current message starts in `text`, and how many pieces it came in. */
  messageStart: number;
  messageChunks: number;
  /** The next text starts a new paragraph, because a tool ran in between. */
  needsBreak: boolean;
  tools: Record<string, ToolCall>;
  /** The same record that the interface builds from the frames. */
  parts: MessagePart[];
}

/** Tokens and cost of one turn. `cost` is null when the agent did not report it. */
export interface TurnUsage {
  /** Everything the model read, including what came from or went into the provider's cache. */
  inputTokens: number;
  outputTokens: number;
  cost: number | null;
}

export interface TranscriptMessage {
  role: 'user' | 'assistant';
  content: string;
  parts?: MessagePart[];
}

interface Translation {
  turn: TurnState;
  frames: ChatFrame[];
}

const list = (value: unknown): any[] => (Array.isArray(value) ? value : []);

const TOOL_STATUS = { pending: 'pending', in_progress: 'running', completed: 'completed', failed: 'failed' };

const STOP_NOTES = {
  max_tokens: '_Stopped: the reply reached the token limit._',
  max_turn_requests: '_Stopped: the agent reached its step limit for one turn._',
  refusal: '_Stopped: the rest of the reply was refused._'
};

function frame(turn: TurnState, event: 'chat' | 'agent', payload: Record<string, any>): ChatFrame {
  return { type: 'event', event, payload: { runId: turn.runId, sessionKey: turn.sessionKey, ...payload } };
}

function chatText(turn: TurnState, state: 'delta' | 'final', text: string, extra = {}): ChatFrame {
  const messageId = turn.messageId ? { id: turn.messageId } : {};
  return frame(turn, 'chat', { state, message: { role: 'assistant', ...messageId, content: [{ type: 'text', text }] }, ...extra });
}

/** Text to show for one ACP content block. Links are shown, never fetched. */
export function blockText(block: any): string {
  if (!block || typeof block !== 'object') return '';
  if (block.type === 'text') return String(block.text ?? '');
  if (block.type === 'resource_link') return String(block.title || block.name || block.uri || '');
  if (block.type === 'resource') return String(block.resource?.text ?? block.resource?.uri ?? '');
  return block.type ? `[${block.type}]` : '';
}

/** A tool's command line, whether the agent sends it as one string or as a list of arguments. */
export function toolCommand(call: ToolCall): string {
  const command = call.rawInput?.command;
  if (Array.isArray(command)) return command.join(' ');
  return typeof command === 'string' ? command : '';
}

/** `tool_call_update` carries only what changed, so keep the earlier fields. */
export function mergeToolCall(previous: ToolCall | undefined, update: any): ToolCall {
  const merged: any = { ...previous };
  for (const key of ['toolCallId', 'title', 'name', 'kind', 'status', 'content', 'locations', 'rawInput', 'rawOutput']) {
    if (update?.[key] !== undefined && update[key] !== null) merged[key] = update[key];
  }
  return merged;
}

/** What the tool gave back, without the file changes. */
function toolOutput(call: ToolCall): string {
  const blocks = list(call.content).filter((item) => item?.type === 'content').map((item) => blockText(item.content));
  return blocks.filter(Boolean).join('\n') || (typeof call.rawOutput === 'string' ? call.rawOutput : '');
}

function describeTool(call: ToolCall) {
  const text = (value: unknown) => (typeof value === 'string' ? value : '');
  const details = {
    command: toolCommand(call),
    path: text(list(call.locations)[0]?.path) || text(call.rawInput?.path),
    url: text(call.rawInput?.url),
    query: text(call.rawInput?.query)
  };
  const kind = call.kind && call.kind !== 'other' ? call.kind : '';
  // The title usually repeats the command or path, so it is only used when there is neither.
  const hasDetails = Object.values(details).some(Boolean);
  const { path, ...rest } = details;
  const report = cutReport({
    name: (hasDetails && (call.name || kind)) || call.title || call.name || kind || 'tool',
    status: TOOL_STATUS[call.status || 'pending'] || 'running',
    ...rest,
    title: text(call.title),
    kind,
    locations: readLocations(call.locations),
    output: toolOutput(call),
    // `content` holds everything the tool reports now, so these take the place of its earlier changes.
    diffs: list(call.content).filter((item) => item?.type === 'diff' && text(item.path) && typeof item.newText === 'string')
      .map(({ path, oldText, newText }) => ({ path, oldText: typeof oldText === 'string' ? oldText : null, newText }))
  });
  return { ...report, path, toolCallId: call.toolCallId };
}

function translateTool(turn: TurnState, update: any): Translation {
  const id = String(update.toolCallId);
  const after = mergeToolCall(turn.tools[id], { ...update, toolCallId: id });
  const data = describeTool(after);
  const parts = addTool(turn.parts, readToolData(data));
  const next = { ...turn, tools: { ...turn.tools, [id]: after }, needsBreak: turn.text !== '', parts };
  return { turn: next, frames: parts === turn.parts ? [] : [frame(turn, 'agent', { stream: 'tool', data })] };
}

/**
 * ACP chunks add to a message, but some agents end a streamed message by sending all of it again with
 * notes around it. Keeps only what comes after the part the user has already seen.
 * shortcut: a message that came in one piece is left alone, because its repeat could be real text, and
 * so is one whose words changed. Upgrade when ACP gets a way to replace a message.
 */
function withoutRepeat(turn: TurnState, chunk: string): string {
  const seen = turn.text.slice(turn.messageStart).trim();
  const at = turn.messageChunks > 1 && seen ? chunk.indexOf(seen) : -1;
  return at < 0 ? chunk : chunk.slice(at + seen.length);
}

function translateText(turn: TurnState, update: any): Translation {
  const messageId = update.messageId ?? null;
  const isNewMessage = messageId !== null && turn.messageId !== null && messageId !== turn.messageId;
  const continues = turn.messageChunks > 0 && !turn.needsBreak && !isNewMessage;
  const chunk = continues && messageId !== null ? withoutRepeat(turn, blockText(update.content)) : blockText(update.content);
  if (!chunk) return { turn, frames: [] };

  const wantsBreak = turn.text !== '' && (turn.needsBreak || isNewMessage) && !turn.text.endsWith('\n\n');
  const added = wantsBreak ? `\n\n${chunk.replace(/^\n+/, '')}` : chunk;
  const text = turn.text + added;

  // The interface treats a delta that starts with the whole message so far as a repeat of it, and
  // drops that part ("ha" then "ha"). Send the full text in that case, so that nothing is lost.
  const delta = added.startsWith(turn.text) ? text : added;
  const next = {
    ...turn,
    text,
    messageId: messageId ?? turn.messageId,
    messageStart: continues ? turn.messageStart : text.length - added.length,
    messageChunks: continues ? turn.messageChunks + 1 : 1,
    needsBreak: false
  };
  return { turn: { ...next, parts: addText(turn.parts, added, next.messageId) }, frames: [chatText(next, 'delta', delta)] };
}

/** Something that DRAM itself has to say in a chat. */
export function noteFrame(sessionKey: string, text: string): ChatFrame {
  return { type: 'event', event: 'agent', payload: { sessionKey, stream: 'note', data: { text } } };
}

export function startTurn(runId: string, sessionKey: string): Translation {
  const turn: TurnState = { runId, sessionKey, text: '', messageId: null, messageStart: 0, messageChunks: 0, needsBreak: false, tools: {}, parts: [] };
  return { turn, frames: [frame(turn, 'agent', { stream: 'lifecycle', data: { phase: 'start' } })] };
}

export function translateUpdate(turn: TurnState, update: any): Translation {
  switch (update?.sessionUpdate) {
    case 'agent_message_chunk':
      return translateText(turn, update);
    case 'agent_thought_chunk': {
      const thinking = blockText(update.content);
      if (!thinking) return { turn, frames: [] };
      return {
        turn: { ...turn, parts: addThought(turn.parts, thinking) },
        frames: [frame(turn, 'agent', { stream: 'assistant', data: { type: 'thinking', thinking } })]
      };
    }
    case 'tool_call':
    case 'tool_call_update':
      return update.toolCallId ? translateTool(turn, update) : { turn, frames: [] };
    case 'plan': {
      const entries = list(update.entries).map((entry) => ({ content: String(entry?.content ?? ''), status: String(entry?.status ?? 'pending') }));
      const parts = setPlan(turn.parts, entries);
      return { turn: { ...turn, parts }, frames: parts === turn.parts ? [] : [frame(turn, 'agent', { stream: 'plan', data: { entries } })] };
    }
    default:
      return { turn, frames: [] };
  }
}

/** `extra` joins the final event: `usage`, and `meta.model` so the usage counts against the right model. */
export function finishTurn(turn: TurnState, stopReason: string, extra: Record<string, any> = {}): ChatFrame[] {
  const end = frame(turn, 'agent', { stream: 'lifecycle', data: { phase: 'end' } });
  // The user stopped it. What was said is already on screen, and repeating it would show it twice.
  if (stopReason === 'cancelled') return [end, frame(turn, 'chat', { state: 'final' })];
  if (stopReason === 'refusal' && !turn.text) return failTurn(turn, 'This request was refused.');

  const note = STOP_NOTES[stopReason] || (turn.text ? '' : '_There was no reply._');
  const text = [turn.text, note].filter(Boolean).join('\n\n');
  return [end, chatText(turn, 'final', text, extra)];
}

/** Ends what the agent said by itself. All of it is on screen, and there may have been no text at all. */
export const endLateTurn = (turn: TurnState): ChatFrame[] => finishTurn(turn, 'cancelled');

export function failTurn(turn: TurnState, errorMessage: string): ChatFrame[] {
  return [
    frame(turn, 'agent', { stream: 'lifecycle', data: { phase: 'error', error: errorMessage } }),
    frame(turn, 'chat', { state: 'error', errorMessage })
  ];
}

/**
 * Reads the running totals in ACP's `usage`.
 *
 * ACP does not say whether `inputTokens` includes cached input, and agents differ. Some also leave
 * cache writes out, so the parts cannot simply be added up. `totalTokens` is the sum of every kind,
 * so whatever it holds beyond input and output is cached input, or thinking that the agent counts
 * apart from its output.
 */
export function readUsage(tokens: any, cost: number | null): TurnUsage {
  const count = (key: string) => Math.max(0, Number(tokens?.[key]) || 0);
  const inputTokens = count('inputTokens');
  const outputTokens = count('outputTokens');
  const thoughtTokens = count('thoughtTokens');
  const cached = count('cachedReadTokens') + count('cachedWriteTokens');
  const rest = Math.max(0, count('totalTokens') - inputTokens - outputTokens);
  const thoughtIsApart = thoughtTokens > 0 && rest === thoughtTokens + cached;
  return thoughtIsApart
    ? { inputTokens: inputTokens + cached, outputTokens: outputTokens + thoughtTokens, cost }
    : { inputTokens: inputTokens + rest, outputTokens, cost };
}

/**
 * ACP reports usage as a running total for the session. Returns what this turn added, or null when
 * the earlier total is unknown (a session that was just loaded) or the agent reports no tokens.
 */
export function turnUsage(before: TurnUsage | null, after: TurnUsage | null): TurnUsage | null {
  if (!before || !after) return null;
  const added = (key: 'inputTokens' | 'outputTokens') => Math.max(0, after[key] - before[key]);
  return {
    inputTokens: added('inputTokens'),
    outputTokens: added('outputTokens'),
    cost: after.cost === null ? null : Math.max(0, after.cost - (before.cost ?? 0))
  };
}
