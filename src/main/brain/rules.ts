/**
 * The user's own rules for every agent, in one plain `AGENTS.md` that the user owns. The rules of a project stay in
 * the project, where each agent reads them by itself.
 *
 * Invariants:
 * - DRAM only reads the file, except that it makes one when there is none.
 * - The file is read each time it is needed, so a saved change counts for the next chat.
 * - Rules that cannot be used are left out as a whole, with the reason. Half a rule could say the opposite.
 */
import fs from 'fs/promises';
import path from 'path';

/** Every chat pays for them, and a small model has no room for more. */
const MAX_BYTES = 32 * 1024;

const START = `<!--
Your rules for every agent in DRAM. Write them below this note, in plain words. For example:

- Answer in British English, in short sentences.
- Ask me before you add a dependency.

This note is not sent. Rules for one project belong in an AGENTS.md in that project.
-->
`;
/** Only at the top, because one further down can be an example in a rule. */
const NOTE = /^\s*<!--[\s\S]*?-->/;

export interface RulesNow {
  /** Empty when there are none. */
  text: string;
  mistake: string | null;
}

export class Rules {
  constructor(readonly file: string) { }

  async read(): Promise<RulesNow> {
    try {
      const { size } = await fs.stat(this.file);
      if (size > MAX_BYTES) throw new Error(`The file is too big. It can have ${MAX_BYTES / 1024} KB.`);
      const text = new TextDecoder('utf-8', { fatal: true }).decode(await fs.readFile(this.file));
      if (text.includes('\0')) throw new TypeError();
      return { text: text.replace(NOTE, '').trim(), mistake: null };
    } catch (err) {
      if (err.code === 'ENOENT') return { text: '', mistake: null };
      const why = err instanceof TypeError ? 'It is not plain text in UTF-8.' : err.code ? `DRAM cannot read it (${err.code}).` : err.message;
      return { text: '', mistake: `Your rules are left out. ${why} They are in ${this.file}.` };
    }
  }

  /** Makes a file with a note in it when there is none, and gives where it is. */
  async makeFile(): Promise<string> {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    await fs.writeFile(this.file, START, { flag: 'wx' }).catch((err) => { if (err.code !== 'EEXIST') throw err; });
    return this.file;
  }
}
