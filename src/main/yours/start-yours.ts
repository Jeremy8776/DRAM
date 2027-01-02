/** Connects the user's own files to the window and the page. */
import { app, shell } from 'electron';
import os from 'os';
import path from 'path';
import { readLayout } from '../../shared/layout.js';
import { readShortcuts } from '../../shared/shortcuts.js';
import type { YoursHandlerDeps } from '../ipc/yours.js';
import { FolderWatch } from '../themes/watch-folder.js';
import { moveChatList } from './move-chat-list.js';
import { UserFile } from './user-file.js';

export const SAFE_MODE = '--safe-mode';

/** The same start again, with or without the user's files. */
function restart(isSafe: boolean): void {
  const args = process.argv.slice(1).filter((arg) => arg !== SAFE_MODE);
  app.relaunch({ args: isSafe ? [...args, SAFE_MODE] : args });
  app.quit();
}

export async function startYours({ stateManager, windowManager, readsFile, debugLog }): Promise<YoursHandlerDeps> {
  const folder = path.join(os.homedir(), '.dram');
  const make = <T>(name: 'shortcuts' | 'layout', read: (value: unknown) => T, onNews: (value: T) => void = () => undefined) => new UserFile<T>({
    file: path.join(folder, `${name}.json`),
    readsFile,
    read,
    key: `interface.lastGood.${name}`,
    settings: stateManager,
    onChange: (state) => {
      onNews(state.value);
      windowManager.sendToRenderer('yours:changed', name, state);
    }
  });
  const files = {
    shortcuts: make('shortcuts', readShortcuts),
    layout: make('layout', readLayout, ({ zoom }) => windowManager.setZoom(zoom))
  };
  await Promise.all(Object.values(files).map((file) => file.start()));
  await moveChatList(files.layout, stateManager).catch((err) => debugLog('[Yours] The list of chats stays in the settings:', err.message));
  windowManager.setZoom(files.layout.state().value.zoom);

  const reload = () => {
    for (const file of Object.values(files)) file.reload().catch((err) => debugLog('[Yours] Reading failed:', err.message));
  };
  const watch = new FolderWatch(folder, reload, debugLog);
  const startWatch = () => { if (readsFile) watch.start(); };
  startWatch();
  return { files, open: (file) => shell.openPath(file), onFile: startWatch, restart };
}
