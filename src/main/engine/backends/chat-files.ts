/**
 * Keeps conversations on disk for engines that do not remember them: one plain JSON file per chat.
 *
 * Invariants:
 * - A file is replaced as a whole, so a crash while saving leaves the last good version.
 * - A file that cannot be read is reported and left alone, never treated as an empty chat.
 */
import { createHash } from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import type { TranscriptMessage } from './acp-translate.js';

export interface ChatStore {
  load(sessionKey: string): Promise<TranscriptMessage[]>;
  /** An empty list forgets the chat. */
  save(sessionKey: string, messages: TranscriptMessage[]): Promise<void>;
}

function isMessage(value: any): value is TranscriptMessage {
  return (value?.role === 'user' || value?.role === 'assistant') && typeof value.content === 'string';
}

export function createChatFiles(folder: string): ChatStore {
  // The key is text from the interface, so it never becomes part of a path.
  const fileOf = (sessionKey: string) => path.join(folder, `${createHash('sha256').update(sessionKey).digest('hex').slice(0, 32)}.json`);

  return {
    async load(sessionKey) {
      const file = fileOf(sessionKey);
      let text: string;
      try {
        text = await fs.readFile(file, 'utf8');
      } catch (err) {
        if (err.code === 'ENOENT') return [];
        throw err;
      }
      try {
        const { messages } = JSON.parse(text);
        if (Array.isArray(messages) && messages.every(isMessage)) return messages.map(({ role, content }) => ({ role, content }));
      } catch { /* reported below */ }
      throw new Error('DRAM could not read the saved chat. Clear the chat to start again.');
    },

    async save(sessionKey, messages) {
      const file = fileOf(sessionKey);
      if (messages.length === 0) {
        await fs.rm(file, { force: true });
        return;
      }
      await fs.mkdir(folder, { recursive: true });
      const draft = `${file}.tmp`;
      const saved = messages.map(({ role, content }) => ({ role, content }));
      await fs.writeFile(draft, JSON.stringify({ sessionKey, messages: saved }, null, 2), 'utf8');
      await fs.rename(draft, file);
    }
  };
}
