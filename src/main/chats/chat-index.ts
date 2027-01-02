/**
 * The list of saved chats, in one small file. What was said is not in it: `chat-files.ts` keeps that in
 * one file per chat.
 *
 * Invariants:
 * - Every change is written at once. The file is replaced as a whole, so a crash leaves the last good
 *   version. A write that fails is logged, and the next change writes everything again.
 * - A file that cannot be read is moved aside and reported, never overwritten.
 */
import { EventEmitter } from 'events';
import fs from 'fs';
import path from 'path';
import type { ChatRecord } from '../../shared/types/chat.js';

interface Saved {
  chats: ChatRecord[];
  /** The tabs, in order. */
  open: string[];
  active: string | null;
}

const isTextOrNull = (value: unknown) => value === null || typeof value === 'string';

function isRecord(value: any): value is ChatRecord {
  return typeof value?.id === 'string' && typeof value.title === 'string' && typeof value.started === 'boolean'
    && isTextOrNull(value.engineId) && isTextOrNull(value.folder)
    && Number.isFinite(value.createdAt) && Number.isFinite(value.updatedAt);
}

/** Emits `changed` with the record after each change to one, and `removed` with one that is gone. */
export class ChatIndex extends EventEmitter {
  /** True when DRAM has never saved a chat here. */
  isNew = false;
  /** Something that the user should be told, or null. */
  problem: string | null = null;
  private saved: Saved = { chats: [], open: [], active: null };
  private file: string;
  private now: () => number;

  constructor(file: string, now: () => number = Date.now) {
    super();
    this.file = file;
    this.now = now;
    this.read();
  }

  list(): ChatRecord[] {
    return [...this.saved.chats];
  }

  get(id: string): ChatRecord | null {
    return this.saved.chats.find((chat) => chat.id === id) ?? null;
  }

  /** Returns the existing one when the id is taken. */
  add(chat: Partial<ChatRecord> & { id: string; title: string }): ChatRecord {
    const existing = this.get(chat.id);
    if (existing) return existing;
    const time = this.now();
    const record: ChatRecord = { engineId: null, folder: null, started: false, createdAt: time, updatedAt: time, ...chat };
    this.write({ ...this.saved, chats: [...this.saved.chats, record] });
    return record;
  }

  change(id: string, changes: Partial<Omit<ChatRecord, 'id'>>): ChatRecord | null {
    const before = this.get(id);
    if (!before) return null;
    const record = { ...before, ...changes };
    this.write({ ...this.saved, chats: this.saved.chats.map((chat) => (chat.id === id ? record : chat)) });
    this.emit('changed', record);
    return record;
  }

  /**
   * The engine's own title replaces the one made from the first message. It is left out when the chat has
   * moved to another engine. When the user can name a chat, that name must win over this one.
   */
  nameByEngine(id: string, engineId: string, title: string): void {
    const chat = this.get(id);
    if (chat?.engineId === engineId && chat.title !== title) this.change(id, { title });
  }

  /** The chat was used just now. */
  touch(id: string, started: boolean): void {
    this.change(id, { started, updatedAt: this.now() });
  }

  remove(id: string): void {
    const record = this.get(id);
    const { chats, open, active } = this.saved;
    this.write({ chats: chats.filter((chat) => chat.id !== id), open: open.filter((each) => each !== id), active: active === id ? null : active });
    if (record?.pair && this.get(record.pair.with)) this.change(record.pair.with, { pair: undefined });
    if (record) this.emit('removed', record);
  }

  get tabs(): { open: string[]; active: string | null } {
    return { open: [...this.saved.open], active: this.saved.active };
  }

  setTabs(open: string[], active: string | null): void {
    const known = [...new Set(open)].filter((id) => this.get(id));
    this.write({ ...this.saved, open: known, active: active !== null && known.includes(active) ? active : null });
  }

  private read(): void {
    let text: string;
    try {
      text = fs.readFileSync(this.file, 'utf8');
    } catch (err) {
      if (err.code === 'ENOENT') {
        this.isNew = true;
        return;
      }
      throw err;
    }
    try {
      const { chats, open, active } = JSON.parse(text);
      if (!Array.isArray(chats) || !chats.every(isRecord)) throw new Error('not a list of chats');
      this.saved = { chats, open: Array.isArray(open) ? open.filter((id) => typeof id === 'string') : [], active: typeof active === 'string' ? active : null };
    } catch {
      const aside = `${this.file.replace(/\.json$/, '')}-damaged-${this.now()}.json`;
      fs.renameSync(this.file, aside);
      this.problem = `DRAM could not read its list of saved chats, and started a new one. The old list is kept as ${path.basename(aside)}.`;
    }
  }

  private write(next: Saved): void {
    this.saved = next;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(`${this.file}.tmp`, JSON.stringify(next, null, 2), 'utf8');
      fs.renameSync(`${this.file}.tmp`, this.file);
    } catch (err) {
      // A chat must not stop working because its list could not be saved.
      console.error('[Chats] Could not save the list of chats:', err.message);
    }
  }
}

/**
 * Fills a new index with the chats that engines already know, from before DRAM kept a list.
 * `main` is the first chat, and every engine has one of its own. Only the selected engine's is taken over.
 */
export function importChats(index: ChatIndex, agentSessions: Record<string, Record<string, string>>, currentEngineId: string | null): void {
  const mine = currentEngineId === null ? undefined : agentSessions[currentEngineId]?.main;
  index.add({ id: 'main', ...(mine ? { title: 'Original Chat', engineId: currentEngineId, started: true } : { title: 'New chat' }) });
  for (const [engineId, sessions] of Object.entries(agentSessions)) {
    for (const id of Object.keys(sessions || {})) {
      if (id !== 'main') index.add({ id, title: 'Earlier chat', engineId, started: true });
    }
  }
  index.setTabs(['main'], 'main');
}
