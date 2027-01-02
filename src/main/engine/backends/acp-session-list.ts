/**
 * Reads the chats that an agent keeps itself, such as the ones started in its own terminal (ACP `session/list`).
 * https://agentclientprotocol.com/protocol/v1/session-list
 *
 * Invariants:
 * - Everything here comes from the agent, so an entry that is not as ACP says is left out.
 * - Reading ends, also when an agent goes on giving pages.
 */
import path from 'path';
import type { AgentChat, AgentChatList } from '../../../shared/types/chat.js';
import { visible } from './acp-permission.js';
import type { RpcConnection } from './acp-rpc.js';

const MAX_PAGES = 20;
const MAX_CHATS = 200;
const MAX_TITLE = 200;
const MAX_ID = 1000;
const PAGE_TIMEOUT_MS = 30_000;

/** Listing is of no use when the agent cannot open a chat again. */
export const canListSessions = (capabilities: any): boolean => Boolean(capabilities?.sessionCapabilities?.list)
  && Boolean(capabilities.loadSession || capabilities.sessionCapabilities.resume);

function placeOf(folder: string): string {
  const full = path.resolve(folder);
  return process.platform === 'win32' ? full.toLowerCase() : full;
}

/** Null when the entry is not usable, or is about another folder than the one that was asked for. */
function readEntry(entry: any, place: string): AgentChat | null {
  const { sessionId, cwd, title, updatedAt } = entry || {};
  if (typeof sessionId !== 'string' || !sessionId || sessionId.length > MAX_ID) return null;
  if (typeof cwd !== 'string' || !path.isAbsolute(cwd) || placeOf(cwd) !== place) return null;
  const time = typeof updatedAt === 'string' ? Date.parse(updatedAt) : NaN;
  return {
    id: sessionId,
    title: typeof title === 'string' ? visible(title.replace(/\s+/g, ' ').trim()).slice(0, MAX_TITLE) : '',
    updatedAt: Number.isNaN(time) ? null : time
  };
}

/** The chats in this folder, the newest first. `known` are the ones that DRAM has already. */
export async function listSessions(rpc: Pick<RpcConnection, 'request'>, folder: string, known: string[]): Promise<AgentChatList> {
  const place = placeOf(folder);
  const found = new Map<string, AgentChat>();
  const cursors = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES && found.size < MAX_CHATS; page++) {
    const result = await rpc.request('session/list', { cwd: folder, ...(cursor === undefined ? {} : { cursor }) }, PAGE_TIMEOUT_MS);
    for (const entry of Array.isArray(result?.sessions) ? result.sessions : []) {
      const chat = readEntry(entry, place);
      if (chat && !known.includes(chat.id)) found.set(chat.id, chat);
    }
    cursor = typeof result?.nextCursor === 'string' ? result.nextCursor : undefined;
    if (cursor === undefined || cursors.has(cursor)) {
      cursor = undefined;
      break;
    }
    cursors.add(cursor);
  }
  const chats = [...found.values()].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  return { chats: chats.slice(0, MAX_CHATS), hasMore: cursor !== undefined || chats.length > MAX_CHATS };
}
