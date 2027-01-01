/**
 * Finds saved chats by what was said in them, by what the agent did, and by their title, agent and folder.
 *
 * Invariants:
 * - A chat is found when it has every word of the question, in any order and in any of those places.
 * - A chat that cannot be read is still found by its title, and does not stop the search.
 * - What a tool gave back and the lines of a change are not searched: they are long, and have nearly every word.
 * - Only a few chats are in memory as a whole at one time.
 *
 * shortcut: the first search reads every saved chat. Their words are then kept in memory until the chat changes.
 * 1,000 chats of 1 MB took about 1.5 seconds in 01/2027. Keep an index on disk when users have more than that.
 */
import type { ChatMatch, ChatMessage, ChatRecord } from '../../shared/types/chat.js';
import type { MessagePart } from '../../shared/types/message-parts.js';
import { inBatches } from '../checkpoints/copy-store.js';
import type { ChatStore } from '../engine/backends/chat-files.js';
import type { ChatIndex } from './chat-index.js';

/** How much is shown before and after the word that was found. */
const BEFORE = 30;
const AFTER = 120;
/** How many chats are read at one time. */
const READERS = 8;

interface Words {
  said: string[];
  /** What the agent thought, planned and did. */
  work: string[];
}

interface Known {
  /** When the chat was last used, as the index had it. */
  at: number;
  /** A promise, so that two searches at the same time read a chat once. */
  words: Promise<Words>;
}

export interface SearchDeps {
  index: Pick<ChatIndex, 'list' | 'get'>;
  messages: Pick<ChatStore<ChatMessage>, 'load'>;
  /** What the user calls this engine, or nothing when DRAM no longer has it. */
  nameOf(engineId: string): string | undefined;
}

export class ChatSearch {
  private deps: SearchDeps;
  private known = new Map<string, Known>();

  constructor(deps: SearchDeps) {
    this.deps = deps;
  }

  async find(question: string): Promise<ChatMatch[]> {
    const words = [...new Set(question.toLowerCase().split(/\s+/).filter(Boolean))];
    for (const id of this.known.keys()) if (!this.deps.index.get(id)) this.known.delete(id);
    if (words.length === 0) return [];
    const matches = await inBatches(this.deps.index.list(), async (chat) => this.match(chat, await this.wordsOf(chat), words), READERS);
    return matches.filter((match) => match !== null);
  }

  private match(chat: ChatRecord, { said, work }: Words, words: string[]): ChatMatch | null {
    const texts = [...said, ...work];
    const about = [chat.title, chat.engineId && this.deps.nameOf(chat.engineId), chat.worktree?.folder ?? chat.folder].filter(Boolean).join('\n').toLowerCase();
    const lower = texts.map((text) => text.toLowerCase());
    if (!words.every((word) => about.includes(word) || lower.some((text) => text.includes(word)))) return null;
    const at = placeOf(lower, words);
    if (at < 0) return { id: chat.id, words: null };
    return { id: chat.id, words: excerpt(texts[at], lower[at], words), ...(at >= said.length ? { isWork: true as const } : {}) };
  }

  private wordsOf({ id, updatedAt }: ChatRecord): Promise<Words> {
    const known = this.known.get(id);
    if (known?.at === updatedAt) return known.words;
    const words = this.deps.messages.load(id).then((messages) => ({
      said: messages.map(({ content }) => content).filter(Boolean),
      work: messages.flatMap(({ parts = [] }) => parts.filter(({ type }) => type !== 'text').flatMap(wordsIn))
    })).catch((): Words => {
      // Tried again at the next search.
      if (this.known.get(id)?.words === words) this.known.delete(id);
      return { said: [], work: [] };
    });
    this.known.set(id, { at: updatedAt, words });
    return words;
  }
}

const together = (...fields: (string | undefined)[]) => [...new Set(fields.filter(Boolean))].join(' · ');

/** The words of a part that are worth a search. */
function wordsIn(part: MessagePart): string[] {
  switch (part.type) {
    case 'text':
    case 'thought': return [part.text];
    case 'tool': return [together(part.title, part.name, part.command, part.query, part.url, ...(part.locations ?? []).map(({ path }) => path))];
    case 'diff': return [part.path];
    case 'plan': return [...part.entries.map(({ content }) => content), together(part.path, part.text)].filter(Boolean);
    case 'summary': return [part.text].filter(Boolean);
    case 'mail': return [together(part.who, part.text)];
    case 'agent': return [together(part.title, part.description), ...part.parts.flatMap(wordsIn)].filter(Boolean);
  }
}

/** The text to show: one that has all words, or else the first one that has any of them. -1 when there is none. */
function placeOf(lower: string[], words: string[]): number {
  const all = lower.findIndex((text) => words.every((word) => text.includes(word)));
  return all >= 0 ? all : lower.findIndex((text) => words.some((word) => text.includes(word)));
}

function excerpt(text: string, lower: string, words: string[]): string {
  const place = Math.min(...words.map((word) => lower.indexOf(word)).filter((each) => each >= 0));
  const start = Math.max(0, place - BEFORE);
  const piece = text.slice(start, place + AFTER).replace(/\s+/g, ' ').trim();
  return `${start > 0 ? '…' : ''}${piece}${place + AFTER < text.length ? '…' : ''}`;
}
