/**
 * DRAM IPC - Saved chats: the list, what was said in each, and which engine and folder each one uses.
 */
import fs from 'fs/promises';
import path from 'path';
import type { ChatEngine, ChatMessage, ChatRecord } from '../../shared/types/chat.js';
import type { ChatIndex } from '../chats/chat-index.js';
import { capabilitiesOf } from '../engine/backends/backend-registry.js';
import type { BackendRegistry, GatewayEngine } from '../engine/backends/backend-registry.js';
import type { ChatStore } from '../engine/backends/chat-files.js';
import { validateString } from '../ipc-validation.js';

const CHAT_ID = /^[\w:-]{1,100}$/;
const MAX_TITLE = 200;

export interface ChatDeps {
  index: ChatIndex;
  messages: ChatStore<ChatMessage>;
  registry: BackendRegistry;
  getDefaultFolder(): Promise<string>;
}

const describe = (engine: GatewayEngine): ChatEngine => ({ id: engine.id, name: engine.name, ...capabilitiesOf(engine) });

/** Work without a word counts too: the agent may have changed something in the folder. */
const hasAnswer = (messages: ChatMessage[]) => messages.some(({ role, content, failed, parts }) => role === 'assistant' && !failed
  && (Boolean(content) || Boolean(parts?.some((part) => part?.type === 'tool'))));

export function registerChatHandlers(ipc, windowManager, debugLog, { index, messages, registry, getDefaultFolder }: ChatDeps) {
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

  /** Only before the agent has answered, because a new agent or folder would know nothing of what was said. */
  ipc.handle('chats:place', async (_event, id, place: { engineId?: string; folder?: string }) => {
    const chat = find(id);
    if (chat.started) throw new Error('This chat has started. Open a new chat to use another agent or folder.');
    const changes: Partial<ChatRecord> = {};
    if (place?.engineId !== undefined) {
      if (!registry.hasEngine(validateString(place.engineId, 100))) throw new Error(`Unknown engine: ${place.engineId}`);
      changes.engineId = place.engineId;
    }
    if (place?.folder !== undefined) {
      const folder = validateString(place.folder, 1000);
      if (!path.isAbsolute(folder) || !(await fs.stat(folder).catch(() => null))?.isDirectory()) throw new Error('This folder does not exist.');
      changes.folder = folder;
    }
    forget(chat);
    return index.change(chat.id, changes);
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
    await messages.save(chat.id, []);
    index.remove(chat.id);
  });

  ipc.handle('chats:getMessages', async (_event, id) => messages.load(find(id).id));

  ipc.handle('chats:saveMessages', async (_event, id, list: ChatMessage[]) => {
    const chat = find(id);
    if (!Array.isArray(list)) throw new Error('Invalid messages');
    await messages.save(chat.id, list);
    index.touch(chat.id, hasAnswer(list));
  });
}
