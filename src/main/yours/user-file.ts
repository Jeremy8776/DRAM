/**
 * One small JSON file of the user that changes DRAM, such as the shortcuts or the layout.
 *
 * Invariants:
 * - A file with a mistake changes nothing: the last good values stay, also after a restart, and it is never written.
 * - There is no file until the user changes something. Without one, DRAM's own values hold.
 * - A reset keeps the old file beside it, under another name.
 * - In safe mode the file is neither read nor written.
 */
import fs from 'fs/promises';
import { layOut, writeWhole } from '../json-file.js';
import { KeyedQueue } from '../keyed-queue.js';
import type { UserFileState } from '../../shared/types/yours.js';

const MAX_BYTES = 256 * 1024;

export interface UserFileDeps<T> {
  file: string;
  readsFile: boolean;
  /** Checks what the JSON holds. Throws with what is wrong. */
  read(value: unknown): T;
  /** What the last good file held is kept under this key. */
  key: string;
  settings: { get(key: string): any; set(key: string, value: unknown): Promise<unknown> };
  onChange(state: UserFileState<T>): void;
}

export class UserFile<T> {
  private value: T;
  private mistake: string | null = null;
  private shown = '';
  private queue = new KeyedQueue();

  constructor(private deps: UserFileDeps<T>) {
    this.value = deps.read({});
  }

  async start(): Promise<void> {
    await this.look();
    this.shown = JSON.stringify(this.state());
  }

  state(): UserFileState<T> {
    return { file: this.deps.file, value: this.value, mistake: this.mistake, readsFile: this.deps.readsFile };
  }

  reload(): Promise<void> {
    return this.change(async () => undefined);
  }

  /** Changes only what is in `part`, and takes the names in `drop` out. Everything else in the file stays. */
  save(part: Record<string, unknown>, drop: string[] = []): Promise<void> {
    return this.change(async () => {
      if (!this.deps.readsFile) throw new Error('DRAM runs in safe mode, which leaves your own files alone. Start it normally first.');
      if (this.mistake) throw new Error(`${this.deps.file} has a mistake. ${this.mistake} Put that right in the file first.`);
      const text = await this.text() ?? '{}';
      const next = { ...JSON.parse(text.replace(/^\uFEFF/, '') || '{}'), ...part };
      for (const name of drop) delete next[name];
      this.deps.read(next);
      await writeWhole(this.deps.file, layOut(text, next));
      await this.look();
    });
  }

  /** DRAM's own values again. Gives where the old file is now, or null when there was none. */
  async reset(): Promise<string | null> {
    if (!this.deps.readsFile) throw new Error('DRAM runs in safe mode, so its own values are in use already.');
    const old = this.deps.file.replace(/\.json$/, '.old.json');
    let isKept = true;
    await this.change(async () => {
      await fs.rename(this.deps.file, old).catch((err) => {
        if (err.code !== 'ENOENT') throw new Error(`DRAM could not put ${this.deps.file} aside (${err.code}). Nothing changed.`);
        isKept = false;
      });
      await this.look();
    });
    return isKept ? old : null;
  }

  /** Makes an empty file when there is none, and gives where it is. */
  async makeFile(): Promise<string> {
    if (await this.text() === null) await writeWhole(this.deps.file, '{\n}\n');
    return this.deps.file;
  }

  private change(run: () => Promise<void>): Promise<void> {
    return this.queue.run('file', async () => {
      await this.look();
      try {
        await run();
      } finally {
        const now = JSON.stringify(this.state());
        if (now !== this.shown) {
          this.shown = now;
          this.deps.onChange(this.state());
        }
      }
    });
  }

  private async text(): Promise<string | null> {
    try {
      if ((await fs.stat(this.deps.file)).size > MAX_BYTES) throw new Error('The file is too big.');
      return await fs.readFile(this.deps.file, 'utf8');
    } catch (err) {
      if (err.code === 'ENOENT') return null;
      throw err.code ? new Error(`DRAM cannot read the file (${err.code}).`) : err;
    }
  }

  private async look(): Promise<void> {
    if (!this.deps.readsFile) return;
    const { key, settings, read } = this.deps;
    try {
      const text = await this.text();
      let json: unknown;
      try {
        json = text === null ? {} : JSON.parse(text.replace(/^\uFEFF/, ''));
      } catch (err) {
        throw new Error(`It is not correct JSON: ${err.message}`);
      }
      this.value = read(json);
      this.mistake = null;
      await settings.set(key, this.value);
    } catch (err) {
      const isFirst = this.mistake === null && this.shown === '';
      this.mistake = err.message;
      // After a restart, this is where the last good values are.
      if (isFirst) this.value = this.readLast();
    }
  }

  private readLast(): T {
    try {
      return this.deps.read(this.deps.settings.get(this.deps.key) ?? {});
    } catch {
      return this.deps.read({});
    }
  }
}
