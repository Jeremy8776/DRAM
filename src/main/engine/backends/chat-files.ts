/**
 * Keeps conversations on disk: one plain JSON file per chat. DRAM keeps what it showed in one folder, and
 * an engine that forgets every request keeps what it has to send again in another.
 *
 * Invariants:
 * - Writes to one chat happen in the order they were asked for.
 * - A file is replaced as a whole, so a crash while saving leaves the last good version.
 * - A file that cannot be read is reported and left alone, never treated as an empty chat.
 */
import fs from 'fs/promises';
import path from 'path';
import { hasWork, readParts, restParts } from '../../../shared/message-parts.js';
import type { ReplyChanges } from '../../../shared/types/changes.js';
import type { ChatMessage, ReplyUsage, SavedNotice } from '../../../shared/types/chat.js';
import type { TranscriptMessage } from './acp-translate.js';
import { fileKeyOf, isImageName } from './image-files.js';

export interface ChatStore<M extends ChatMessage = TranscriptMessage> {
  load(sessionKey: string): Promise<M[]>;
  /** An empty list forgets the chat. */
  save(sessionKey: string, messages: M[]): Promise<void>;
}

const ROLES = ['user', 'assistant', 'note', 'notice'];
const isMessage = (value: any) => ROLES.includes(value?.role) && typeof value.content === 'string';
function readChanges(value: any): ReplyChanges | null {
  if (typeof value?.id !== 'string' || !Number.isInteger(value.files)) return null;
  return { id: value.id, files: value.files, ...(typeof value.problem === 'string' ? { problem: value.problem } : {}) };
}

const isAmount = (value: unknown) => value === null || (typeof value === 'number' && Number.isFinite(value) && value >= 0);
function readUsage(value: any): ReplyUsage | null {
  const { inputTokens, outputTokens, cost } = value ?? {};
  return [inputTokens, outputTokens, cost].every(isAmount) ? { inputTokens, outputTokens, cost } : null;
}

/** A file that was changed by hand must not stop the chat. */
function readNotice(value: any, title: string): SavedNotice {
  const text = (field: unknown) => (typeof field === 'string' ? field : '');
  return { from: text(value?.from), severity: text(value?.severity), title, description: text(value?.description), count: Number.isInteger(value?.count) && value.count > 0 ? value.count : 1 };
}

/** Only what belongs in the file. */
function keep({ role, content, failed, parts, changes, byDram, asked, images, imageFiles, usage, notice }: ChatMessage): ChatMessage {
  const known = readParts(parts);
  const changed = readChanges(changes);
  const names = Array.isArray(imageFiles) ? imageFiles.filter(isImageName) : [];
  const used = readUsage(usage);
  return {
    role, content, ...(failed ? { failed: true } : {}), ...(hasWork(known) ? { parts: known } : {}), ...(changed ? { changes: changed } : {}),
    ...(byDram === 'check' || byDram === 'brief' ? { byDram } : {}), ...(typeof asked === 'string' ? { asked } : {}),
    ...(Number.isInteger(images) && images! > 0 ? { images } : {}),
    ...(names.length > 0 ? { imageFiles: names } : {}), ...(used ? { usage: used } : {}), ...(role === 'notice' ? { notice: readNotice(notice, content) } : {})
  };
}

const atRest = (message: ChatMessage): ChatMessage => (message.parts ? { ...message, parts: restParts(message.parts) } : message);

/**
 * Until 01/2027, a reply with a code block was saved as that block only, below these words. The record of its work
 * still has everything that the agent said. A reply without such a record stays cut.
 */
const CUT = 'Code preview (full source is in Canvas):\n\n```';
function mendCut(message: ChatMessage): ChatMessage {
  if (message.role !== 'assistant' || !message.content.startsWith(CUT)) return message;
  const said = (message.parts ?? []).flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n\n');
  const code = message.content.slice(CUT.length).split('\n').slice(1, -1).join('\n');
  return code && said.includes(code) ? { ...message, content: said } : message;
}

/** shortcut: a long chat is written again in full each time. Append instead when chats reach many megabytes. */
export function createChatFiles<M extends ChatMessage = TranscriptMessage>(folder: string): ChatStore<M> {
  const writing = new Map<string, Promise<void>>();
  const fileOf = (sessionKey: string) => path.join(folder, `${fileKeyOf(sessionKey)}.json`);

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
        if (Array.isArray(messages) && messages.every(isMessage)) return messages.map(keep).map(atRest).map(mendCut) as M[];
      } catch { /* reported below */ }
      throw new Error('DRAM could not read the saved chat. Clear the chat to start again.');
    },

    save(sessionKey, messages) {
      if (!messages.every(isMessage)) return Promise.reject(new Error('These are not chat messages.'));
      const file = fileOf(sessionKey);
      const text = JSON.stringify({ sessionKey, messages: messages.map(keep) }, null, 2);
      const write = (writing.get(file) ?? Promise.resolve()).catch(() => undefined).then(() => replace(file, messages.length === 0 ? null : text));
      writing.set(file, write);
      return write.finally(() => { if (writing.get(file) === write) writing.delete(file); });
    }
  };

  async function replace(file: string, text: string | null): Promise<void> {
    if (text === null) {
      await fs.rm(file, { force: true });
      return;
    }
    await fs.mkdir(folder, { recursive: true });
    const draft = `${file}.tmp`;
    await fs.writeFile(draft, text, 'utf8');
    await fs.rename(draft, file);
  }
}
