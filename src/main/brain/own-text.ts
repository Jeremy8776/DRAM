/**
 * A plain text file that the user owns, and that goes to every agent: the rules, and the memory.
 *
 * Invariants:
 * - The file is read each time it is needed, so a saved change counts for the next chat.
 * - DRAM makes the file when there is none, with a note at the top that is not sent. It never writes over one.
 * - A text that cannot be used is left out as a whole, with the reason. Half of it could say the opposite.
 */
import fs from 'fs/promises';
import path from 'path';

/** Only at the top, because one further down can be an example in the text. */
const NOTE = /^\s*<!--[\s\S]*?-->/;

export interface TextNow {
  /** Empty when there is none. */
  text: string;
  mistake: string | null;
}

interface Kind {
  /** Such as "Your rules are". */
  subject: string;
  /** Every chat pays for it, and a small model has no room for more. */
  maxBytes: number;
  /** What a new file holds. */
  start: string;
}

export class OwnText {
  constructor(readonly file: string, protected readonly kind: Kind) { }

  async read(): Promise<TextNow> {
    const { subject, maxBytes } = this.kind;
    try {
      const { size } = await fs.stat(this.file);
      if (size > maxBytes) throw new Error(`The file is too big. It can have ${maxBytes / 1024} KB.`);
      const text = new TextDecoder('utf-8', { fatal: true }).decode(await fs.readFile(this.file));
      if (text.includes('\0')) throw new TypeError();
      return { text: text.replace(NOTE, '').trim(), mistake: null };
    } catch (err) {
      if (err.code === 'ENOENT') return { text: '', mistake: null };
      const why = err instanceof TypeError ? 'It is not plain text in UTF-8.' : err.code ? `DRAM cannot read it (${err.code}).` : err.message;
      return { text: '', mistake: `${subject} left out. ${why} The file is ${this.file}.` };
    }
  }

  /** Makes a file with a note in it when there is none, and gives where it is. */
  async makeFile(): Promise<string> {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    await fs.writeFile(this.file, this.kind.start, { flag: 'wx' }).catch((err) => { if (err.code !== 'EEXIST') throw err; });
    return this.file;
  }
}
