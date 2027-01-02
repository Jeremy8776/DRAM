/** Connects the panels to the user's folder, the settings, DRAM's page and Electron. */
import { session, shell } from 'electron';
import { randomUUID } from 'crypto';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import type { PanelAsk } from '../../shared/types/panels.js';
import type { PanelHandlerDeps } from '../ipc/panels.js';
import { FolderWatch } from '../themes/watch-folder.js';
import { PanelGuests } from './panel-guests.js';
import { PanelPowers } from './panel-powers.js';
import { Panels } from './panels.js';
import type { PanelRun } from './panels.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ANSWER_MS = 10_000;
/** How deep a panel's folder is followed for a saved file. */
const DEPTH = 6;

/** Questions to DRAM's page, and its answers. */
export class PageQuestions {
  private waiting = new Map<string, { resolve(value: unknown): void; reject(err: Error): void }>();

  ask(host: { send(channel: string, ...args: unknown[]): void } | null, ask: PanelAsk): Promise<unknown> {
    if (!host) return Promise.reject(new Error('The panel is not on screen.'));
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      const done = () => { clearTimeout(timer); this.waiting.delete(id); };
      const timer = setTimeout(() => { done(); reject(new Error('DRAM’s page did not answer.')); }, ANSWER_MS);
      this.waiting.set(id, { resolve: (value) => { done(); resolve(value); }, reject: (err) => { done(); reject(err); } });
      host.send('panels:ask', id, ask);
    });
  }

  answer(id: string, { value, problem }: { value?: unknown; problem?: unknown }): void {
    const waiting = this.waiting.get(id);
    if (problem) waiting?.reject(new Error(String(problem)));
    else waiting?.resolve(value);
  }
}

export async function startPanels({ stateManager, windowManager, readsFolder, look, rendererDir, debugLog }): Promise<PanelHandlerDeps> {
  const root = path.join(os.homedir(), '.dram');
  const folder = path.join(root, 'panels');
  const panels = new Panels({
    folder,
    readsFolder,
    settings: stateManager,
    onChange: (overview) => windowManager.sendToRenderer('panels:changed', overview)
  });
  const questions = new PageQuestions();
  const powers = new PanelPowers({
    panels,
    dataFolder: path.join(root, 'panel-data'),
    askPage: (run: PanelRun, ask) => questions.ask(guests.hostOf(run), ask)
  });
  const guests = new PanelGuests({
    panels,
    powers,
    sessionFor: (partition) => session.fromPartition(partition),
    preload: path.join(HERE, '..', '..', 'preload', 'panel.cjs'),
    css: async () => [await fs.readFile(path.join(rendererDir, 'css', 'variables.css'), 'utf8'), look(), await fs.readFile(path.join(HERE, 'panel.css'), 'utf8')].join('\n'),
    debugLog
  });
  await panels.start().catch((err) => debugLog('[Panels] Reading failed:', err.message));

  const watch = new FolderWatch(folder, () => { panels.reload().catch((err) => debugLog('[Panels] Reading failed:', err.message)); }, debugLog, DEPTH);
  const onFolder = () => { if (readsFolder) watch.start(); };
  onFolder();
  return {
    panels,
    guests,
    questions,
    example: path.join(HERE, 'example'),
    open: (place) => shell.openPath(place),
    putAway: (place) => shell.trashItem(place),
    onFolder
  };
}
