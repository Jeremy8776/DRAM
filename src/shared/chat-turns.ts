/**
 * The turns of a chat, as the points that a branch can start from. Pure, and used by main and the interface.
 *
 * Invariant: a turn begins with something that the user asked. What DRAM sent about a check belongs to the turn before
 * it. So the number of a turn stays the same when DRAM adds remarks to the chat.
 */
import type { ChatMessage } from './types/chat.js';

type Said = Pick<ChatMessage, 'role' | 'byDram'>;

export const isTurnStart = ({ role, byDram }: Said): boolean => role === 'user' && byDram !== 'check';

export const countTurns = (messages: Said[]): number => messages.filter(isTurnStart).length;

/** What was said in the first `turns` turns, and what came after them. */
export function splitAtTurn<Message extends Said>(messages: Message[], turns: number): { kept: Message[]; later: Message[] } {
  let seen = 0;
  const end = messages.findIndex((message) => isTurnStart(message) && ++seen > turns);
  return end < 0 ? { kept: messages, later: [] } : { kept: messages.slice(0, end), later: messages.slice(end) };
}

const ASKS = 'The user asks now:';

/** What goes to the agent of a branch. Without anything to tell first, the request goes out as it is. */
export const branchText = (told: string, request: string): string => (told.trim() ? `${told.trimEnd()}\n\n${ASKS}\n\n${request}` : request);
