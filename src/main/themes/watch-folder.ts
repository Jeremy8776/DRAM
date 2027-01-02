/** Tells when a file in a folder was saved, a moment after the last change, because editors save in several steps. */
import chokidar from 'chokidar';
import type { FSWatcher } from 'chokidar';
import fs from 'fs';
import path from 'path';

const WAIT_MS = 200;

export class FolderWatch {
  private watcher: FSWatcher | null = null;
  private timer: NodeJS.Timeout | undefined;

  constructor(private folder: string, private onSaved: () => void, private debugLog: (...args: unknown[]) => void, private depth = 0) { }

  /** Does nothing while there is no folder, so call it again after the folder was made. */
  start(): void {
    if (this.watcher || !fs.existsSync(this.folder)) return;
    this.watcher = chokidar.watch(this.folder, { depth: this.depth, ignoreInitial: true, ignored: (place) => /^\.|^node_modules$/.test(path.relative(this.folder, place).split(path.sep).pop()!) });
    this.watcher.on('all', () => {
      clearTimeout(this.timer);
      this.timer = setTimeout(this.onSaved, WAIT_MS);
    });
    this.watcher.on('error', (err) => this.debugLog(`[Watch] ${this.folder} cannot be watched:`, (err as Error).message));
  }

  async stop(): Promise<void> {
    clearTimeout(this.timer);
    await this.watcher?.close();
    this.watcher = null;
  }
}
