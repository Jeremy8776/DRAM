/**
 * The list of themes, and which one is on screen. DRAM's own themes and the user's are registered in the same way.
 *
 * Invariants:
 * - There is always a look: DRAM's own theme is the answer whenever the chosen one cannot be used.
 * - A file with a mistake changes nothing on screen. The last good look of the chosen theme is kept with the
 *   settings, so this holds after a restart too.
 * - No file of the user is changed or deleted here. A copy always gets a new name.
 * - In safe mode the user's folder is not read, and the choice is kept for the next normal start.
 */
import { createHash } from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import type { Theme, ThemeOverview, ThemeScheme } from '../../shared/types/themes.js';
import { KeyedQueue } from '../keyed-queue.js';
import { checkContrast } from './theme-contrast.js';
import { themeCss } from './theme-css.js';
import { readTheme, writeTheme } from './theme-format.js';
import type { ThemeBases } from './theme-format.js';

export const DEFAULT_THEME = 'dram';
const CHOICE_KEY = 'interface.theme';
const ENDING = '.json';
const MAX_BYTES = 64 * 1024;
const MAX_FILES = 200;

interface Entry {
  id: string;
  isOwn: boolean;
  file: string;
  /** The last good one. Null when the file never was good while DRAM ran. */
  theme: Theme | null;
  mistake: string | null;
  remarks: string[];
}

interface Choice {
  id: string;
  /** The theme as it last was good, in the form of a file. Only for a theme of the user. */
  text?: string;
}

export interface ThemeDeps {
  /** With DRAM's own themes, which use the same form of file. */
  builtIn: string;
  folder: string;
  readsFolder: boolean;
  settings: { get(key: string): any; set(key: string, value: unknown): Promise<unknown> };
  /** Called when another look is on screen, or the list changed. */
  onChange(overview: ThemeOverview, theme: Theme): void;
}

export class Themes {
  private entries = new Map<string, Entry>();
  private bases: ThemeBases = {};
  private trying: string | null = null;
  private shown = '';
  private queue = new KeyedQueue();

  constructor(private deps: ThemeDeps) { }

  /** Call once, before anything asks for the look. */
  async start(): Promise<void> {
    for (const file of await this.filesIn(this.deps.builtIn)) await this.register(file, false);
    for (const { theme } of this.entries.values()) if (theme) this.bases[theme.scheme] = theme;
    if (!this.entries.get(DEFAULT_THEME)?.theme) throw new Error('DRAM has no theme of its own.');
    await this.readFolder();
    this.shown = JSON.stringify(this.overview());
  }

  /** Reads the user's folder again. Safe to call at any time. */
  reload(): Promise<void> {
    return this.change(async () => undefined);
  }

  theme(): Theme {
    return this.look().theme;
  }

  css(): string {
    return themeCss(this.theme());
  }

  /** The page starts again, so a try is over. */
  async endTry(): Promise<void> {
    if (this.trying !== null) await this.change(async () => { this.trying = null; });
  }

  overview(): ThemeOverview {
    const { theme, note } = this.look();
    return {
      folder: this.deps.folder,
      chosen: this.choice().id,
      trying: this.trying,
      note,
      readsFolder: this.deps.readsFolder,
      themes: [...this.entries.values()].sort((a, b) => Number(a.isOwn) - Number(b.isOwn) || a.id.localeCompare(b.id)).map((entry) => ({
        id: entry.id,
        name: entry.theme?.name ?? entry.id,
        author: entry.theme?.author ?? null,
        isOwn: entry.isOwn,
        scheme: entry.theme?.scheme ?? null,
        mistake: entry.mistake,
        remarks: entry.remarks,
        swatch: entry.theme ? (['background', 'raised', 'text', 'accent'] as const).map((color) => entry.theme!.colors[color]) : []
      })),
      version: createHash('sha256').update(themeCss(theme)).digest('hex').slice(0, 12)
    };
  }

  /** Shows a theme without choosing it. Null goes back to the chosen one. */
  try(id: string | null): Promise<void> {
    return this.change(async () => {
      if (id !== null) this.usable(id);
      this.trying = id;
    });
  }

  choose(id: string): Promise<void> {
    return this.change(async () => {
      await this.save(this.usable(id));
      this.trying = null;
    });
  }

  /** DRAM's own look again. The user's files stay. */
  reset(): Promise<void> {
    return this.choose(DEFAULT_THEME);
  }

  /** Writes a theme to a new file in the user's folder, chooses it, and gives the file. */
  async copy(id: string): Promise<string> {
    if (!this.deps.readsFolder) throw new Error('DRAM runs in safe mode, which leaves your own themes alone. Start it normally first.');
    let made = '';
    await this.change(async () => {
      const { theme } = this.usable(id);
      await fs.mkdir(this.deps.folder, { recursive: true });
      for (let count = 1; !made; count++) {
        const end = count === 1 ? '' : ` ${count}`;
        const file = path.join(this.deps.folder, `my-${id.replace(/^my-/, '')}${end.replace(' ', '-')}${ENDING}`);
        const name = `My ${theme.name.replace(/^My /, '')}`.slice(0, 50) + end;
        try {
          await fs.writeFile(file, writeTheme({ ...theme, name }), { flag: 'wx' });
          made = file;
        } catch (err) {
          if (err.code !== 'EEXIST' || count >= MAX_FILES) throw new Error(`DRAM could not write ${file} (${err.code ?? err.message}).`);
        }
      }
      await this.readFolder();
      await this.save(this.usable(path.basename(made, ENDING)));
      this.trying = null;
    });
    return made;
  }

  /** Where the user's own theme is. */
  fileOf(id: string): string {
    const entry = this.entries.get(id);
    if (!entry?.isOwn) throw new Error('This theme is not in your folder.');
    return entry.file;
  }

  async makeFolder(): Promise<string> {
    await fs.mkdir(this.deps.folder, { recursive: true });
    return this.deps.folder;
  }

  /** One change at a time, each on what the folder says then. */
  private change(run: () => Promise<void>): Promise<void> {
    return this.queue.run('themes', async () => {
      await this.readFolder();
      await run();
      await this.keepLastGood();
      if (this.trying !== null && !this.entries.get(this.trying)?.theme) this.trying = null;
      const overview = this.overview();
      const now = JSON.stringify(overview);
      if (now === this.shown) return;
      this.shown = now;
      this.deps.onChange(overview, this.theme());
    });
  }

  private choice(): Choice {
    const saved = this.deps.settings.get(CHOICE_KEY);
    return typeof saved?.id === 'string' ? saved : { id: DEFAULT_THEME };
  }

  private usable(id: string): Entry & { theme: Theme } {
    const entry = this.entries.get(id);
    if (!entry) throw new Error('This theme is not there any more.');
    if (!entry.theme || entry.mistake) throw new Error(`${entry.mistake} Put that right in the file first.`);
    return entry as Entry & { theme: Theme };
  }

  private async save({ id, isOwn, theme }: Entry & { theme: Theme }): Promise<void> {
    if (await this.deps.settings.set(CHOICE_KEY, isOwn ? { id, text: writeTheme(theme) } : { id }) === false) throw new Error('DRAM could not save your choice.');
  }

  private async keepLastGood(): Promise<void> {
    const { id, text } = this.choice();
    const entry = this.entries.get(id);
    if (entry?.isOwn && entry.theme && !entry.mistake && writeTheme(entry.theme) !== text) await this.save(entry as Entry & { theme: Theme });
  }

  private look(): { theme: Theme; note: string | null } {
    const own = this.entries.get(DEFAULT_THEME)!.theme!;
    const tried = this.trying === null ? null : this.entries.get(this.trying)?.theme;
    if (tried) return { theme: tried, note: null };
    const { id, text } = this.choice();
    const entry = this.entries.get(id);
    if (!entry) {
      return { theme: own, note: this.deps.readsFolder ? `The theme "${id}" is not in your folder any more, so DRAM shows its own look.` : 'DRAM runs in safe mode, so it shows its own look. Your theme comes back at the next normal start.' };
    }
    if (!entry.mistake) return { theme: entry.theme!, note: null };
    const last = entry.theme ?? this.readLast(text);
    return { theme: last ?? own, note: `${path.basename(entry.file)} has a mistake, so ${last ? 'its last good look stays' : 'DRAM shows its own look'} until you put it right. ${entry.mistake}` };
  }

  private readLast(text: unknown): Theme | null {
    try {
      const theme = readTheme(String(text), this.bases);
      return checkContrast(theme.colors).mistake ? null : theme;
    } catch {
      return null;
    }
  }

  private async filesIn(folder: string): Promise<string[]> {
    const names = await fs.readdir(folder).catch((err) => {
      if (err.code === 'ENOENT') return [];
      throw err;
    });
    return names.filter((name) => name.toLowerCase().endsWith(ENDING) && !name.startsWith('.')).sort((a, b) => a.localeCompare(b)).slice(0, MAX_FILES).map((name) => path.join(folder, name));
  }

  private async readFolder(): Promise<void> {
    if (!this.deps.readsFolder) return;
    // A folder that cannot be read now leaves the list as it was.
    const files = await this.filesIn(this.deps.folder).catch(() => null);
    if (!files) return;
    const ids = new Set(files.map((file) => path.parse(file).name));
    for (const [id, entry] of this.entries) if (entry.isOwn && !ids.has(id)) this.entries.delete(id);
    for (const file of files) await this.register(file, true);
  }

  private async register(file: string, isOwn: boolean): Promise<void> {
    const id = path.parse(file).name;
    const taken = [...this.entries.values()].find((entry) => !entry.isOwn && entry.id.toLowerCase() === id.toLowerCase());
    if (isOwn && taken) {
      // Under another key, so that DRAM's own theme stays what it is.
      this.entries.set(`${id} (yours)`, { id: `${id} (yours)`, isOwn, file, theme: null, remarks: [], mistake: `DRAM has a theme with the file name "${id}" already. Give this file another name.` });
      return;
    }
    let theme: Theme | null = this.entries.get(id)?.theme ?? null;
    let found: ReturnType<typeof checkContrast>;
    try {
      const read = await this.read(file);
      found = checkContrast(read.colors);
      if (!found.mistake) theme = read;
    } catch (err) {
      found = { mistake: err.message, remarks: [] };
    }
    this.entries.set(id, { id, isOwn, file, theme, ...found });
  }

  private async read(file: string): Promise<Theme> {
    const text = await fs.stat(file).then(async (stat) => {
      if (!stat.isFile()) throw new Error('This is not a file.');
      if (stat.size > MAX_BYTES) throw new Error('This file is too big for a theme.');
      return fs.readFile(file, 'utf8');
    }, (err) => { throw new Error(`DRAM cannot read this file (${err.code}).`); });
    return readTheme(text, this.bases);
  }
}
