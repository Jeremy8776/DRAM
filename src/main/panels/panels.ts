/**
 * The user's panels: which there are, which one may use its powers, and which are open.
 *
 * Invariants:
 * - A panel has a power only while the user's yes is for exactly the content that runs. Each use asks again here, so a
 *   yes that is taken back counts at once.
 * - A folder with a mistake changes nothing: the last good content stays in use.
 * - The user's files are written only when a new panel is made, under a new name.
 * - In safe mode the folder is not read, and nothing can be opened.
 */
import { randomUUID } from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import type { PanelOverview, PanelSummary } from '../../shared/types/panels.js';
import { KeyedQueue } from '../keyed-queue.js';
import { isPlainName } from '../user-text.js';
import { readContent } from './panel-files.js';
import type { PanelContent } from './panel-files.js';
import { describePowers, remarkOn } from './panel-format.js';

const ALLOWED_KEY = 'interface.panels';
const MAX_PANELS = 50;
const SAFE_MODE = 'DRAM runs in safe mode, which leaves your own panels alone. Start it normally first.';

interface Entry {
  id: string;
  /** The last good one since DRAM started. */
  content: PanelContent | null;
  mistake: string | null;
}

/** One panel on screen. */
export interface PanelRun {
  id: string;
  panelId: string;
  content: PanelContent;
  /** The user opened it without its powers. */
  isBare: boolean;
  /** Stops what it is waiting for. */
  stop: AbortController;
}

export interface PanelDeps {
  folder: string;
  readsFolder: boolean;
  settings: { get(key: string): any; set(key: string, value: unknown): Promise<unknown> };
  onChange(overview: PanelOverview): void;
}

export class Panels {
  private entries: Entry[] = [];
  private runs = new Map<string, PanelRun>();
  private shown = '';
  private queue = new KeyedQueue();

  constructor(private deps: PanelDeps) { }

  async start(): Promise<void> {
    await this.look();
    this.shown = JSON.stringify(this.overview());
  }

  overview(): PanelOverview {
    return { folder: this.deps.folder, readsFolder: this.deps.readsFolder, panels: this.entries.map((entry) => this.describe(entry)) };
  }

  reload(): Promise<void> {
    return this.change(() => this.look());
  }

  /** `version` is what the user saw, so a yes can never be for something else. */
  allow(id: string, version: string): Promise<void> {
    return this.change(async () => {
      await this.look();
      this.contentOf(id, version);
      await this.saveAllowed({ ...this.allowed(), [id]: version });
    });
  }

  takeBack(id: string): Promise<void> {
    return this.change(async () => {
      const { [id]: _gone, ...rest } = this.allowed();
      await this.saveAllowed(rest);
      for (const run of this.runs.values()) if (run.panelId === id) run.stop.abort();
    });
  }

  open(id: string, version: string, isBare: boolean): PanelRun {
    const content = this.contentOf(id, version);
    if (!isBare && !this.isAllowed(id, content)) throw new Error('This panel needs your yes first.');
    const run: PanelRun = { id: randomUUID(), panelId: id, content, isBare, stop: new AbortController() };
    this.runs.set(run.id, run);
    return run;
  }

  close(runId: string): void {
    this.runs.get(runId)?.stop.abort();
    this.runs.delete(runId);
  }

  run(runId: string): PanelRun | null {
    return this.runs.get(runId) ?? null;
  }

  /** What this panel may use now. */
  powersOf({ id, panelId, content, isBare }: PanelRun): string[] {
    return !isBare && this.runs.has(id) && this.isAllowed(panelId, content) ? content.info.powers : [];
  }

  /** Copies an example under a name that is not in use yet, and gives its folder. */
  async make(example: string): Promise<string> {
    if (!this.deps.readsFolder) throw new Error(SAFE_MODE);
    await fs.mkdir(this.deps.folder, { recursive: true });
    for (let number = 1; number <= MAX_PANELS; number++) {
      const folder = path.join(this.deps.folder, number === 1 ? 'my-panel' : `my-panel-${number}`);
      try {
        await fs.mkdir(folder);
      } catch (err) {
        if (err.code === 'EEXIST') continue;
        throw new Error(`DRAM could not make ${folder} (${err.code}).`);
      }
      // Read and written, not copied as files: the installed app has them inside one archive.
      for (const name of await fs.readdir(example)) await fs.writeFile(path.join(folder, name), await fs.readFile(path.join(example, name)));
      await this.reload();
      return folder;
    }
    throw new Error('There are too many panels with the name "my-panel".');
  }

  /** `putAway` moves the folder to a place where the user can get it back. */
  remove(id: string, putAway: (folder: string) => Promise<void>): Promise<void> {
    return this.change(async () => {
      if (!this.deps.readsFolder) throw new Error(SAFE_MODE);
      await putAway(this.folderOf(id));
      const { [id]: _gone, ...rest } = this.allowed();
      await this.saveAllowed(rest);
      for (const run of [...this.runs.values()]) if (run.panelId === id) this.close(run.id);
      await this.look();
    });
  }

  /** Only for a panel that is in the list, so the page cannot name any other folder. */
  folderOf(id: string): string {
    if (!this.entries.some((entry) => entry.id === id)) throw new Error('This panel is not there any more.');
    return path.join(this.deps.folder, id);
  }

  async makeFolder(): Promise<string> {
    await fs.mkdir(this.deps.folder, { recursive: true });
    return this.deps.folder;
  }

  private contentOf(id: string, version: string): PanelContent {
    if (!this.deps.readsFolder) throw new Error(SAFE_MODE);
    const content = this.entries.find((entry) => entry.id === id)?.content;
    if (!content) throw new Error('This panel is not there any more.');
    if (content.version !== version) throw new Error('This panel changed a moment ago. Look at it again.');
    return content;
  }

  private allowed(): Record<string, string> {
    const saved = this.deps.settings.get(ALLOWED_KEY);
    return saved && typeof saved === 'object' ? saved : {};
  }

  private async saveAllowed(next: Record<string, string>): Promise<void> {
    if (await this.deps.settings.set(ALLOWED_KEY, next) === false) throw new Error('DRAM could not keep your answer. Nothing changed.');
  }

  private isAllowed(id: string, { version, info }: PanelContent): boolean {
    const allowed = this.allowed();
    return info.powers.length === 0 || (Object.hasOwn(allowed, id) && allowed[id] === version);
  }

  private describe({ id, content, mistake }: Entry): PanelSummary {
    const powers = content?.info.powers ?? [];
    const isAllowed = content !== null && this.isAllowed(id, content);
    return {
      id,
      name: content?.info.name ?? id,
      about: content?.info.about ?? null,
      version: content?.version ?? null,
      powers: describePowers(powers),
      remark: remarkOn(powers),
      isAllowed,
      wasAllowed: !isAllowed && Object.hasOwn(this.allowed(), id),
      mistake
    };
  }

  private change(run: () => Promise<void>): Promise<void> {
    return this.queue.run('panels', async () => {
      try {
        await run();
      } finally {
        const overview = this.overview();
        const now = JSON.stringify(overview);
        if (now !== this.shown) {
          this.shown = now;
          this.deps.onChange(overview);
        }
      }
    });
  }

  private async look(): Promise<void> {
    if (!this.deps.readsFolder) return;
    const names = (await fs.readdir(this.deps.folder, { withFileTypes: true }).catch((err) => {
      if (err.code === 'ENOENT') return [];
      throw new Error(`DRAM cannot read ${this.deps.folder} (${err.code}).`);
    })).filter((entry) => !entry.name.startsWith('.') && !entry.isFile()).map(({ name }) => name).sort().slice(0, MAX_PANELS);
    this.entries = await Promise.all(names.map(async (id): Promise<Entry> => {
      const last = this.entries.find((entry) => entry.id === id)?.content ?? null;
      try {
        if (!isPlainName(id)) throw new Error('The name of its folder can have only small letters, digits and single hyphens, and starts with a letter.');
        return { id, content: await readContent(path.join(this.deps.folder, id)), mistake: null };
      } catch (err) {
        return { id, content: last, mistake: err.message };
      }
    }));
  }
}
