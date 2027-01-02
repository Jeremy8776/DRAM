/**
 * The commands that the user wrote, each in a file of its own.
 *
 * Invariants:
 * - A file with a mistake changes nothing: the last good command stays until DRAM closes.
 * - A file is written only when a new one is made, under a new name.
 * - In safe mode the folder is not read, and there are no commands.
 */
import fs from 'fs/promises';
import path from 'path';
import type { OwnCommandEntry, OwnCommandOverview } from '../../shared/types/own-commands.js';
import { KeyedQueue } from '../keyed-queue.js';
import { isPlainName } from '../user-text.js';
import { EXAMPLE, readCommand } from './command-format.js';

const ENDING = '.md';
const MAX_FILES = 200;
const MAX_BYTES = 64 * 1024;
const SAFE_MODE = 'DRAM runs in safe mode, which leaves your own commands alone. Start it normally first.';

export interface OwnCommandDeps {
  folder: string;
  readsFolder: boolean;
  onChange(overview: OwnCommandOverview): void;
}

export class OwnCommands {
  private entries: OwnCommandEntry[] = [];
  private shown = '';
  private queue = new KeyedQueue();

  constructor(private deps: OwnCommandDeps) { }

  async start(): Promise<void> {
    await this.look();
    this.shown = JSON.stringify(this.overview());
  }

  overview(): OwnCommandOverview {
    return { folder: this.deps.folder, readsFolder: this.deps.readsFolder, commands: this.entries };
  }

  reload(): Promise<void> {
    return this.change(async () => undefined);
  }

  /** Writes an example under a name that is not in use yet, and gives its file. */
  async make(): Promise<string> {
    if (!this.deps.readsFolder) throw new Error(SAFE_MODE);
    await fs.mkdir(this.deps.folder, { recursive: true });
    for (let number = 1; number <= MAX_FILES; number++) {
      const file = path.join(this.deps.folder, `my-command${number === 1 ? '' : `-${number}`}${ENDING}`);
      try {
        await fs.writeFile(file, EXAMPLE, { flag: 'wx' });
      } catch (err) {
        if (err.code === 'EEXIST') continue;
        throw new Error(`DRAM could not write ${file} (${err.code}).`);
      }
      await this.reload();
      return file;
    }
    throw new Error('There are too many commands with the name "my-command".');
  }

  /** `putAway` moves the file to a place where the user can get it back. */
  remove(id: string, putAway: (file: string) => Promise<void>): Promise<void> {
    return this.change(() => putAway(this.fileOf(id)));
  }

  /** Only for a command that is in the list, so the page cannot name any other file. */
  fileOf(id: string): string {
    if (!this.entries.some((entry) => entry.id === id)) throw new Error('This command is not there any more.');
    return path.join(this.deps.folder, id + ENDING);
  }

  async makeFolder(): Promise<string> {
    await fs.mkdir(this.deps.folder, { recursive: true });
    return this.deps.folder;
  }

  private change(run: () => Promise<void>): Promise<void> {
    return this.queue.run('commands', async () => {
      try {
        await run();
        await this.look();
      } finally {
        const now = JSON.stringify(this.overview());
        if (now !== this.shown) {
          this.shown = now;
          this.deps.onChange(this.overview());
        }
      }
    });
  }

  private async look(): Promise<void> {
    if (!this.deps.readsFolder) return;
    const names = (await fs.readdir(this.deps.folder).catch((err) => {
      if (err.code === 'ENOENT') return [];
      throw new Error(`DRAM cannot read ${this.deps.folder} (${err.code}).`);
    })).filter((name) => name.endsWith(ENDING) && !name.startsWith('.')).sort().slice(0, MAX_FILES);
    this.entries = await Promise.all(names.map(async (name): Promise<OwnCommandEntry> => {
      const id = name.slice(0, -ENDING.length);
      try {
        if (!isPlainName(id)) throw new Error('The name of the file can have only small letters, digits and single hyphens, starts with a letter, and has 40 characters at most.');
        return { id, command: readCommand(id, await this.read(path.join(this.deps.folder, name))), mistake: null };
      } catch (err) {
        return { id, command: this.entries.find((entry) => entry.id === id)?.command ?? null, mistake: err.message };
      }
    }));
  }

  private async read(file: string): Promise<string> {
    const stat = await fs.stat(file).catch((err) => { throw new Error(`DRAM cannot read this file (${err.code}).`); });
    if (!stat.isFile()) throw new Error('This is not a file.');
    if (stat.size > MAX_BYTES) throw new Error(`The file is too big. A command can have ${MAX_BYTES / 1024} KB.`);
    return fs.readFile(file, 'utf8').catch((err) => { throw new Error(`DRAM cannot read this file (${err.code}).`); });
  }
}
