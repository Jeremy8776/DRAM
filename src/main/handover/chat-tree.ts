/**
 * The tree of chats: one chat with all that it came from, and all that came from those.
 *
 * Invariants:
 * - Every chat is in the tree once, also when the saved list says that two chats came from each other.
 * - A chat that cannot be read is still there, without its turns, and the others are not lost with it.
 */
import { IMAGE_MARK } from '../../shared/image-words.js';
import { isTurnStart, splitAtTurn } from '../../shared/chat-turns.js';
import type { ChatMessage, ChatRecord } from '../../shared/types/chat.js';
import type { ChatTree, TreeChat, TreeTurn } from '../../shared/types/handover.js';
import { inBatches } from '../checkpoints/copy-store.js';

const MAX_WORDS = 160;
/** How many chats are read at one time. */
const READERS = 8;

export interface TreeDeps {
  chats: ChatRecord[];
  load(chatId: string): Promise<ChatMessage[]>;
  nameOf(engineId: string): string | null;
}

/** What the user said in this message, without what DRAM put before it. Empty when it is all DRAM's. */
export function askedIn({ content, byDram, asked, images }: ChatMessage): string {
  if (asked !== undefined) return asked;
  return byDram === 'brief' || (images && content === IMAGE_MARK) ? '' : content;
}

function shorten(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > MAX_WORDS ? `${line.slice(0, MAX_WORDS - 1).trimEnd()}…` : line;
}

function turnsOf(messages: ChatMessage[]): TreeTurn[] {
  return messages.filter(isTurnStart).map((message, at) => {
    const { later } = splitAtTurn(messages, at);
    const { kept } = splitAtTurn(later, 1);
    return { words: shorten(askedIn(message)), images: message.images ?? 0, isAnswered: kept.some(({ role, failed }) => role === 'assistant' && !failed) };
  });
}

/** The oldest chat that is still there, and if it came from one that is not. */
function startOf(chatId: string, byId: Map<string, ChatRecord>): { start: ChatRecord; isGone: boolean } | null {
  let start = byId.get(chatId);
  if (!start) return null;
  const seen = new Set([start.id]);
  while (start.from) {
    const before = byId.get(start.from.chatId);
    if (!before) return { start, isGone: true };
    if (seen.has(before.id)) break;
    seen.add(before.id);
    start = before;
  }
  return { start, isGone: false };
}

export async function makeTree(chatId: string, { chats, load, nameOf }: TreeDeps): Promise<ChatTree | null> {
  const found = startOf(chatId, new Map(chats.map((chat) => [chat.id, chat])));
  if (!found) return null;
  const family = [found.start];
  const seen = new Set([found.start.id]);
  for (const { id } of family) {
    for (const chat of chats) {
      if (chat.from?.chatId !== id || seen.has(chat.id)) continue;
      seen.add(chat.id);
      family.push(chat);
    }
  }
  const nodes = await inBatches(family, async ({ id, title, engineId, from, worktree }): Promise<TreeChat> => {
    const messages = await load(id).catch(() => null);
    return {
      id, title, agentName: engineId === null ? null : nameOf(engineId), kind: from?.kind ?? null, at: from?.at ?? null,
      isInCopy: Boolean(worktree), isUnreadable: messages === null, turns: turnsOf(messages ?? []), branches: []
    };
  }, READERS);
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const [root] = nodes;
  family.slice(1).forEach((chat, i) => {
    const node = nodes[i + 1];
    const parent = byId.get(chat.from!.chatId)!;
    // The chat above may have been cleared since, or not know where this one left it.
    node.at = Math.min(node.at ?? parent.turns.length, parent.turns.length);
    parent.branches.push(node);
  });
  root.kind = root.at = null;
  for (const { branches } of nodes) branches.sort((a, b) => a.at! - b.at!);
  return { root, isStartGone: found.isGone };
}
