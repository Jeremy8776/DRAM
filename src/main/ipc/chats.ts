/**
 * DRAM IPC - Saved chats: the list, what was said in each, and which engine and folder each one uses.
 */
import { randomUUID } from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import type { AgentChat, ChatEngine, ChatMessage, ChatRecord } from '../../shared/types/chat.js';
import type { ChatIndex } from '../chats/chat-index.js';
import type { ImageRoom } from '../chats/image-room.js';
import { ChatSearch } from '../chats/chat-search.js';
import { isRow } from '../../shared/message-parts.js';
import { capabilitiesOf } from '../engine/backends/backend-registry.js';
import type { BackendRegistry, GatewayEngine } from '../engine/backends/backend-registry.js';
import type { ChatStore } from '../engine/backends/chat-files.js';
import type { ImageStore } from '../engine/backends/image-files.js';
import { validateString } from '../ipc-validation.js';
import { isChatNews } from '../notify.js';
import type { ChatNotices } from '../notify.js';
import type { Worktrees } from '../worktrees/worktrees.js';

const CHAT_ID = /^[\w:-]{1,100}$/;
const MAX_TITLE = 200;
const MAX_QUESTION = 200;

export const STILL_MAKING = 'DRAM still makes the separate copy for this chat. Wait until it is ready.';

export interface ChatDeps {
  index: ChatIndex;
  messages: ChatStore<ChatMessage>;
  images: ImageStore;
  imageRoom: ImageRoom;
  registry: BackendRegistry;
  getDefaultFolder(): Promise<string>;
  worktrees: Pick<Worktrees, 'refusalOf' | 'make' | 'letGo'>;
  /** The chats whose separate copy is being made. */
  moving: Set<string>;
}

const isFolder = async (folder: string) => Boolean((await fs.stat(folder).catch(() => null))?.isDirectory());

const describe = (engine: GatewayEngine): ChatEngine => ({ id: engine.id, name: engine.name, ...capabilitiesOf(engine) });

/** Work without a word counts too: the agent may have changed something in the folder, or written a plan. */
const hasAnswer = (messages: ChatMessage[]) => messages.some(({ role, content, failed, parts }) => role === 'assistant' && !failed
  && (Boolean(content) || Boolean(parts?.some((part) => part?.type === 'tool' || (part && isRow(part))))));

export function registerChatHandlers(ipc, windowManager, debugLog, { index, messages, images, imageRoom, registry, getDefaultFolder, worktrees, moving }: ChatDeps, notices: ChatNotices) {
  const find = (id: unknown): ChatRecord => {
    const chat = typeof id === 'string' ? index.get(id) : null;
    if (!chat) throw new Error('DRAM does not have this chat.');
    return chat;
  };

  /** The engine forgets the chat too, unless it never saw it. Not waited for: an engine can need a minute to start. */
  const forget = ({ id, engineId }: ChatRecord) => {
    if (engineId === null) return;
    registry.executeRequest({ type: 'req', id: `forget-${id}`, method: 'sessions.reset', params: { key: id } }, () => { })
      .catch((err) => debugLog(`[Chats] ${engineId} could not forget a chat:`, err.message))
      .then(() => registry.releaseUnused());
  };

  index.on('changed', (chat) => windowManager.sendToRenderer('chats:changed', chat));

  ipc.handle('chats:list', async () => ({
    chats: index.list(),
    ...index.tabs,
    engines: registry.getRegisteredEngines().map(describe),
    defaultEngineId: registry.getCurrentEngineId(),
    defaultFolder: await getDefaultFolder(),
    problem: index.problem
  }));

  // The id comes from the interface, so that a tab can open without waiting for an answer.
  ipc.handle('chats:create', async (_event, id, title) => {
    if (typeof id !== 'string' || !CHAT_ID.test(id)) throw new Error('Invalid chat id');
    return index.add({ id, title: validateString(title, MAX_TITLE) });
  });

  ipc.handle('chats:rename', async (_event, id, title) => index.change(find(id).id, { title: validateString(title, MAX_TITLE) }));

  const mustBeNew = (chat: ChatRecord) => {
    if (chat.started) throw new Error('This chat has started. Open a new chat to use another agent or folder.');
    if (moving.has(chat.id)) throw new Error(STILL_MAKING);
    if (chat.pair) throw new Error('This chat is one side of a comparison, so its agent and folder stay as they are.');
  };

  /** Only before the agent has answered, because a new agent or folder would know nothing of what was said. */
  ipc.handle('chats:place', async (_event, id, place: { engineId?: string; folder?: string }) => {
    const chat = find(id);
    mustBeNew(chat);
    const changes: Partial<ChatRecord> = {};
    if (place?.engineId !== undefined) {
      if (!registry.hasEngine(validateString(place.engineId, 100))) throw new Error(`Unknown engine: ${place.engineId}`);
      if (chat.from?.kind === 'review' && !capabilitiesOf(registry.getEngine(place.engineId)).canReview) throw new Error('DRAM cannot keep this agent from changing files, so it cannot review.');
      changes.engineId = place.engineId;
    }
    if (place?.folder !== undefined) {
      const folder = validateString(place.folder, 1000);
      if (!path.isAbsolute(folder) || !await isFolder(folder)) throw new Error('This folder does not exist.');
      Object.assign(changes, { folder, worktree: undefined });
    }
    forget(chat);
    const placed = index.change(chat.id, changes);
    if (chat.worktree && !placed?.worktree) void worktrees.letGo(chat.worktree.id);
    return placed;
  });

  ipc.handle('chats:whyNoWorktree', async (_event, id) => worktrees.refusalOf(find(id).folder ?? await getDefaultFolder()));

  ipc.handle('chats:makeWorktree', async (_event, id) => {
    const chat = find(id);
    mustBeNew(chat);
    if (chat.worktree) return chat;
    moving.add(chat.id);
    try {
      const folder = chat.folder ?? await getDefaultFolder();
      const made = await worktrees.make(folder);
      forget(chat);
      const moved = index.change(chat.id, { folder: made.folder, worktree: { id: made.id, folder } });
      // The chat was deleted in the meantime.
      if (!moved) void worktrees.letGo(made.id);
      return moved;
    } finally {
      moving.delete(chat.id);
    }
  });

  ipc.handle('chats:setTabs', async (_event, open, active) => {
    if (!Array.isArray(open) || !open.every((id) => typeof id === 'string')) throw new Error('Invalid list of tabs');
    index.setTabs(open, typeof active === 'string' ? active : null);
    void registry.releaseUnused();
  });

  ipc.handle('chats:remove', async (_event, id) => {
    // An empty chat is already gone when its tab closes.
    const chat = typeof id === 'string' ? index.get(id) : null;
    if (!chat) return;
    forget(chat);
    notices.clear(chat.id);
    await messages.save(chat.id, []);
    await images.forget(chat.id);
    index.remove(chat.id);
  });

  /** What the last list had to offer. Only a chat from there can be opened, so the interface names no folder. */
  let offered: { engineId: string; folder: string; worktree?: ChatRecord['worktree']; chats: AgentChat[] } | null = null;

  /** The chats that the agent of this chat keeps itself, in the folder of this chat. */
  ipc.handle('chats:listFromAgent', async (_event, id) => {
    offered = null;
    const chat = find(id);
    const engine = registry.engineFor(chat.id);
    const folder = chat.folder ?? await getDefaultFolder();
    if (!engine.listOwnChats) throw new Error(`${engine.name} cannot list its chats.`);
    if (!await isFolder(folder)) throw new Error("This chat's folder does not exist any more.");
    const list = await engine.listOwnChats(folder);
    offered = { engineId: engine.id, folder, worktree: chat.worktree, chats: list.chats };
    return { ...list, agentName: engine.name, folder };
  });

  ipc.handle('chats:openFromAgent', async (_event, ownId) => {
    const own = offered?.chats.find((each) => each.id === ownId);
    if (!offered || !own) throw new Error('This chat is not in the list any more. Open the list again.');
    const { engineId, folder, worktree } = offered;
    // At once, so that a second press does not open it twice.
    offered = { ...offered, chats: offered.chats.filter((each) => each !== own) };
    const id = `chat-${randomUUID()}`;
    const { tellsHistory } = await registry.getEngine(engineId).adoptChat!(id, own.id);
    index.add({ id, title: own.title || 'New chat', engineId, folder, worktree, started: true });
    return { id, tellsHistory };
  });

  ipc.handle('chats:setUnseen', async (_event, id, isUnseen) => {
    const chat = find(id);
    if (Boolean(chat.isUnseen) !== (isUnseen === true)) index.change(chat.id, { isUnseen: isUnseen === true ? true : undefined });
  });

  ipc.handle('chats:notify', async (_event, id, news) => {
    if (!isChatNews(news)) throw new Error('Invalid news');
    const chat = find(id);
    notices.show(chat.id, chat.title, news);
  });

  ipc.handle('chats:clearNotice', async (_event, id) => notices.clear(validateString(id, 100)));

  const search = new ChatSearch({ index, messages, nameOf: (id) => (registry.hasEngine(id) ? registry.getEngine(id).name : undefined) });
  ipc.handle('chats:search', async (_event, question) => search.find(validateString(question, MAX_QUESTION)));

  ipc.handle('chats:keepImage', async (_event, id, dataUrl) => images.keep(find(id).id, dataUrl));

  ipc.handle('chats:readImage', async (_event, id, name) => images.read(find(id).id, name));

  ipc.handle('chats:imageRoom', async () => imageRoom.size());

  ipc.handle('chats:deleteImages', async () => imageRoom.deleteAll());

  ipc.handle('chats:getMessages', async (_event, id) => messages.load(find(id).id));

  ipc.handle('chats:saveMessages', async (_event, id, list: ChatMessage[]) => {
    const chat = find(id);
    if (!Array.isArray(list)) throw new Error('Invalid messages');
    await messages.save(chat.id, list);
    if (list.length === 0) await images.forget(chat.id);
    index.touch(chat.id, hasAnswer(list));
    // The user cleared it, so nothing of the work that was handed over is left.
    if (list.length === 0 && chat.from) index.change(chat.id, { from: undefined });
  });
}
