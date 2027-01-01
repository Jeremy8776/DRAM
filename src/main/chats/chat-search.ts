/**
 * Finds saved chats by what was said in them, and by their title, agent and folder.
 *
 * Invariants:
 * - A chat is found when it has every word of the question, in any order and in any of those places.
 * - A chat that cannot be read is still found by its title, and does not stop the search.
 *
 * shortcut: the first search reads every saved chat. What was said is then kept in memory until the chat changes.
 * Keep an index on disk when that first search takes longer than a second.
 */
import type { ChatMatch, ChatMessage, ChatRecord } from '../../shared/types/chat.js';
import type { ChatStore } from '../engine/backends/chat-files.js';
import type { ChatIndex } from './chat-index.js';

/** How much is shown before and after the word that was found. */
const BEFORE = 30;
const AFTER = 120;

interface Said {
  /** When the chat was last used, as the index had it. */
  at: number;
  texts: string[];
}

export interface SearchDeps {
  index: Pick<ChatIndex, 'list' | 'get'>;
  messages: Pick<ChatStore<ChatMessage>, 'load'>;
  /** What the user calls this engine, or nothing when DRAM no longer has it. */
  nameOf(engineId: string): string | undefined;
}

export class ChatSearch {
  private deps: SearchDeps;
  private said = new Map<string, Said>();

  constructor(deps: SearchDeps) {
    this.deps = deps;
  }

  async find(question: string): Promise<ChatMatch[]> {
    const words = [...new Set(question.toLowerCase().split(/\s+/).filter(Boolean))];
    for (const id of this.said.keys()) if (!this.deps.index.get(id)) this.said.delete(id);
    if (words.length === 0) return [];
    const matches = await Promise.all(this.deps.index.list().map(async (chat): Promise<ChatMatch | null> => {
      const texts = await this.textsOf(chat);
      const about = [chat.title, chat.engineId && this.deps.nameOf(chat.engineId), chat.worktree?.folder ?? chat.folder].filter(Boolean).join('\n').toLowerCase();
      const lower = texts.map((text) => text.toLowerCase());
      if (!words.every((word) => about.includes(word) || lower.some((text) => text.includes(word)))) return null;
      return { id: chat.id, words: excerpt(texts, lower, words) };
    }));
    return matches.filter((match) => match !== null);
  }

  private async textsOf({ id, updatedAt }: ChatRecord): Promise<string[]> {
    const known = this.said.get(id);
    if (known?.at === updatedAt) return known.texts;
    try {
      const texts = (await this.deps.messages.load(id)).map(({ content }) => content).filter(Boolean);
      this.said.set(id, { at: updatedAt, texts });
      return texts;
    } catch {
      return [];
    }
  }
}

/** The place to show: where all words are together, or else the first one that has any of them. */
function excerpt(texts: string[], lower: string[], words: string[]): string | null {
  const together = lower.findIndex((text) => words.every((word) => text.includes(word)));
  const at = together >= 0 ? together : lower.findIndex((text) => words.some((word) => text.includes(word)));
  if (at < 0) return null;
  const place = Math.min(...words.map((word) => lower[at].indexOf(word)).filter((each) => each >= 0));
  const start = Math.max(0, place - BEFORE);
  const piece = texts[at].slice(start, place + AFTER).replace(/\s+/g, ' ').trim();
  return `${start > 0 ? '…' : ''}${piece}${place + AFTER < texts[at].length ? '…' : ''}`;
}
