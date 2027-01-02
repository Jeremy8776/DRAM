/**
 * What every agent should remember about the user and their work, in one plain `MEMORY.md` that the user owns.
 *
 * Invariants:
 * - A line gets in only when the user writes it, or presses a button beside the full words of it. An agent can only propose one.
 * - DRAM only adds at the end. What is in the file already stays as the user wrote it.
 */
import fs from 'fs/promises';
import { MAX_MEMORY_LINE, MEMORY_MARK } from '../../shared/memory-line.js';
import { KeyedQueue } from '../keyed-queue.js';
import { readOneLine } from '../user-text.js';
import { OwnText } from './own-text.js';

const SUGGEST_KEY = 'interface.memorySuggestions';
/** About 4,000 tokens. */
const MAX_BYTES = 16 * 1024;

const START = `<!--
What every agent in DRAM should remember. One line for each thing. For example:

- I work in London, and write dates as dd/mm/yyyy.
- The design files of the shop are in D:\\Shop\\design.

This note is not sent. Do not write a key or a password here, because every agent reads this file.
-->
`;

const HOW_TO_SUGGEST = `You can propose something for the user's memory, which every agent gets in later chats. Do so only for a lasting fact about the user or their work that will help again, and never for a key, a password or the state of this task. Write it at the end of your reply, on a line of its own that starts with ${MEMORY_MARK}, as one short sentence. The user decides if it is kept. Most replies have none.`;

const sentenceOf = (line: string) => line.trim().replace(/^[-*](?:\s+|$)/, '');

export class Memory extends OwnText {
  private writes = new KeyedQueue();

  constructor(file: string, private settings: { get(key: string): any; set(key: string, value: unknown): Promise<unknown> }) {
    super(file, { subject: 'Your memory is', maxBytes: MAX_BYTES, start: START });
  }

  /** On until the user turns it off. */
  get canSuggest(): boolean {
    return this.settings.get(SUGGEST_KEY) !== false;
  }

  async letSuggest(isOn: boolean): Promise<void> {
    await this.settings.set(SUGGEST_KEY, isOn);
  }

  /** What an agent is told. */
  async tell(): Promise<{ text: string; remark: string | null }> {
    const { text, mistake } = await this.read();
    return {
      text: [
        text && `The user keeps this memory for every agent. It can be older than what the user says in this chat, and then the chat counts.\n\n${text}`,
        this.canSuggest && HOW_TO_SUGGEST
      ].filter(Boolean).join('\n\n'),
      remark: mistake
    };
  }

  /** Which of these lines are in the file already. */
  async has(lines: string[]): Promise<boolean[]> {
    const known = new Set((await this.read()).text.split(/\r?\n/).map(sentenceOf));
    return lines.map((line) => known.has(sentenceOf(line)));
  }

  /** Adds a line at the end. One that is there already is not added again. */
  add(value: unknown): Promise<void> {
    return this.writes.run('add', async () => {
      const line = sentenceOf(readOneLine(value, 'Line', MAX_MEMORY_LINE));
      if (!line) throw new Error('Write what every agent should remember.');
      await this.makeFile();
      const { mistake } = await this.read();
      if (mistake) throw new Error(`DRAM did not add the line. ${mistake}`);
      if ((await this.has([line]))[0]) return;
      const before = await fs.readFile(this.file, 'utf8');
      const end = before.includes('\r\n') ? '\r\n' : '\n';
      const more = `${before === '' || before.endsWith('\n') ? '' : end}- ${line}${end}`;
      if (Buffer.byteLength(before) + Buffer.byteLength(more) > MAX_BYTES) throw new Error(`Your memory is full. It can have ${MAX_BYTES / 1024} KB. Open the file and take out what is no longer needed.`);
      await fs.appendFile(this.file, more);
    });
  }
}
