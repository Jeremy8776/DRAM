/**
 * Tells the user, outside DRAM's window, that a chat needs them. The interface decides when, because only it
 * knows what is on screen.
 *
 * Invariants:
 * - One notification per chat. A newer one takes the place of the older one.
 * - It has the chat's name and nothing that an agent said, because it can show on a locked screen.
 */
import type { ChatNews } from '../shared/types/chat.js';

const WORDS: Record<ChatNews, string> = {
  blocked: 'It asks you something, and waits for the answer.',
  failed: 'It failed.',
  finished: 'It finished.'
};

export const isChatNews = (value: unknown): value is ChatNews => typeof value === 'string' && Object.hasOwn(WORDS, value);

/** Where the user's choice of sound is kept: `all`, `questions`, or anything else for silence. */
export const CHAT_SOUND_KEY = 'interface.chatSound';

const isSilent = (sound: unknown, news: ChatNews) => !(sound === 'all' || (sound === 'questions' && news === 'blocked'));

/** The part of Electron's `Notification` that is used here. */
export interface Notice {
  on(event: 'click' | 'failed', listener: (event: unknown, error?: string) => void): unknown;
  show(): void;
  close(): void;
}

export interface NoticeDeps {
  create(options: { title: string; body: string; silent: boolean }): Notice;
  getSound(): unknown;
  /** The user pressed the notification. */
  onOpen(chatId: string): void;
  debugLog(...args: any[]): void;
}

export class ChatNotices {
  /** Kept here too, because a notification that nobody holds loses its click. */
  private shown = new Map<string, Notice>();
  private deps: NoticeDeps;

  constructor(deps: NoticeDeps) {
    this.deps = deps;
  }

  show(chatId: string, title: string, news: ChatNews): void {
    this.clear(chatId);
    const notice = this.deps.create({ title, body: WORDS[news], silent: isSilent(this.deps.getSound(), news) });
    this.shown.set(chatId, notice);
    notice.on('click', () => {
      this.clear(chatId);
      this.deps.onOpen(chatId);
    });
    // The count in the window still shows, so this is not told to the user.
    notice.on('failed', (_event, error) => this.deps.debugLog('[Notify] Could not show a notification:', error));
    notice.show();
  }

  clear(chatId: string): void {
    this.shown.get(chatId)?.close();
    this.shown.delete(chatId);
  }

  clearAll(): void {
    for (const chatId of [...this.shown.keys()]) this.clear(chatId);
  }
}
