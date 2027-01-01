/**
 * Remembers what an agent offered, and what each chat was set to, so that DRAM can show the agent's controls
 * before the agent has opened a chat. One small JSON file per agent.
 *
 * Invariants:
 * - It is a copy of what the agent said. When the file is lost or broken, the agent says it again in the next chat.
 * - Kept apart from DRAM's settings, because every change there goes to the whole interface.
 */
import fs from 'fs';
import path from 'path';
import { NO_INFO } from './acp-session-info.js';
import type { AgentInfo } from './acp-session-info.js';

/** The same number as for the agent's sessions (`saved-sessions.ts`). */
const MAX_CHATS = 50;

export interface KeptChat {
  /** The value of each option when the agent last spoke, or what the user picked since. */
  values: Record<string, string | boolean>;
  /** The options that the user set, in that order. The agent decides about the others. */
  chosen: string[];
  model: AgentInfo['model'];
  context: AgentInfo['context'];
  totalTokens: number | null;
}

export interface Offer {
  info: AgentInfo;
  /** False when these values are from a chat that went on, so they say nothing about a new one. */
  isForNewChats: boolean;
  images: boolean | null;
}

interface Kept {
  offer: Offer | null;
  chats: [string, KeptChat][];
}

const isObject = (value: unknown): value is Record<string, any> => typeof value === 'object' && value !== null && !Array.isArray(value);

function read(text: string): Kept {
  const { offer, chats } = JSON.parse(text);
  const isOffer = isObject(offer?.info) && Array.isArray(offer.info.options) && Array.isArray(offer.info.commands);
  return {
    offer: isOffer ? { ...offer, info: { ...NO_INFO, ...offer.info } } : null,
    chats: Array.isArray(chats) ? chats.filter((each) => typeof each?.[0] === 'string' && isObject(each[1]?.values) && Array.isArray(each[1].chosen)) : []
  };
}

export class AgentMemory {
  private file: string | null;
  private kept: Kept | null = null;
  private written = '';
  private writing: Promise<void> = Promise.resolve();
  private debugLog: (...args: any[]) => void;

  /** Without a file, it remembers until DRAM quits. */
  constructor(file: string | null = null, debugLog: (...args: any[]) => void = () => { }) {
    this.file = file;
    this.debugLog = debugLog;
  }

  get offer(): Offer | null {
    return this.all().offer;
  }

  set offer(offer: Offer | null) {
    this.write({ ...this.all(), offer });
  }

  chat(sessionKey: string): KeptChat | null {
    return this.all().chats.find(([key]) => key === sessionKey)?.[1] ?? null;
  }

  /** Null forgets the chat. The oldest chats are forgotten when there are too many. */
  setChat(sessionKey: string, chat: KeptChat | null): void {
    const others = this.all().chats.filter(([key]) => key !== sessionKey);
    this.write({ ...this.all(), chats: chat ? [...others, [sessionKey, chat] as [string, KeptChat]].slice(-MAX_CHATS) : others });
  }

  /** Settles when everything is on disk. */
  saved(): Promise<void> {
    return this.writing;
  }

  private all(): Kept {
    if (this.kept) return this.kept;
    this.kept = { offer: null, chats: [] };
    if (!this.file) return this.kept;
    try {
      this.kept = read(fs.readFileSync(this.file, 'utf8'));
    } catch (err) {
      if (err.code !== 'ENOENT') this.debugLog('[ACP] Could not read what an agent offered before:', err.message);
    }
    return this.kept;
  }

  private write(next: Kept): void {
    this.kept = next;
    const { file } = this;
    const text = JSON.stringify(next);
    if (!file || text === this.written) return;
    this.written = text;
    this.writing = this.writing.then(async () => {
      // A newer version is on its way.
      if (text !== this.written) return;
      await fs.promises.mkdir(path.dirname(file), { recursive: true });
      await fs.promises.writeFile(`${file}.tmp`, text, 'utf8');
      await fs.promises.rename(`${file}.tmp`, file);
    }).catch((err) => this.debugLog('[ACP] Could not keep what an agent offers:', err.message));
  }
}
