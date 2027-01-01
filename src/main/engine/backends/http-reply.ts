/**
 * Reads one reply from the OpenAI chat API, streamed or whole.
 *
 * Invariant: a stream that ends without a finish reason or `[DONE]` is a broken reply, not a short one.
 */
import type { TurnUsage } from './acp-translate.js';
import { streamLines } from './stream-lines.js';

export interface Reply {
  /** In ACP's words, which finishTurn() reads. */
  stopReason: string;
  /** Null when the server does not count tokens. */
  usage: TurnUsage | null;
  model: string | null;
}

export interface ReplyEvents {
  onText(text: string): void;
  onThinking(text: string): void;
}

const STOP_REASONS = { length: 'max_tokens', content_filter: 'refusal' };

/** `prompt_tokens` includes cached input, and `completion_tokens` includes thinking. */
function readTokens(usage: any): TurnUsage | null {
  if (!Number.isFinite(usage?.prompt_tokens)) return null;
  return { inputTokens: usage.prompt_tokens, outputTokens: Number(usage.completion_tokens) || 0, cost: null };
}

export async function readReply(response: Response, events: ReplyEvents): Promise<Reply> {
  const reply: Reply = { stopReason: 'end_turn', usage: null, model: null };
  let finished = false;

  const read = (data: any) => {
    if (data?.error) throw new Error(data.error.message || (typeof data.error === 'string' ? data.error : 'The server reported an error.'));
    const choice = data?.choices?.[0];
    const part = choice?.delta ?? choice?.message;
    // Servers have two names for thinking, and the standard has none.
    const thinking = part?.reasoning_content ?? part?.reasoning;
    if (typeof thinking === 'string' && thinking) events.onThinking(thinking);
    if (typeof part?.content === 'string' && part.content) events.onText(part.content);
    if (choice?.finish_reason) {
      finished = true;
      reply.stopReason = STOP_REASONS[choice.finish_reason] || 'end_turn';
    }
    reply.usage = readTokens(data?.usage) ?? reply.usage;
    if (typeof data?.model === 'string' && data.model) reply.model = data.model;
  };

  if (response.headers.get('content-type')?.includes('application/json')) {
    read(await response.json());
    return reply;
  }
  if (!response.body) throw new Error('The reply was empty.');
  for await (const line of streamLines(response.body as any)) {
    if (!line.startsWith('data:')) continue;
    const data = line.slice(5).trim();
    if (data === '[DONE]') {
      finished = true;
      break;
    }
    let chunk: any;
    try {
      chunk = JSON.parse(data);
    } catch {
      throw new Error('The reply could not be read.');
    }
    read(chunk);
  }
  if (!finished) throw new Error('The reply stopped before it was complete.');
  return reply;
}
