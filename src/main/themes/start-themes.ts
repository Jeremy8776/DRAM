/** Connects the themes to the window, the settings and the user's folder. */
import { shell } from 'electron';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import type { ThemeHandlerDeps } from '../ipc/themes.js';
import { Themes } from './themes.js';
import { FolderWatch } from './watch-folder.js';

const BUILT_IN = path.join(path.dirname(fileURLToPath(import.meta.url)), 'built-in');

export async function startThemes({ stateManager, windowManager, readsFolder, debugLog, onLook = () => undefined }): Promise<ThemeHandlerDeps> {
  const folder = path.join(os.homedir(), '.dram', 'themes');
  const themes = new Themes({
    builtIn: BUILT_IN,
    folder,
    readsFolder,
    settings: stateManager,
    onChange: (overview, theme) => {
      windowManager.setLook(theme.colors);
      windowManager.sendToRenderer('themes:changed', overview);
      onLook();
    }
  });
  await themes.start();
  windowManager.setLook(themes.theme().colors);

  const watch = new FolderWatch(folder, () => { themes.reload().catch((err) => debugLog('[Themes] Reading failed:', err.message)); }, debugLog);
  if (readsFolder) watch.start();
  return { themes, open: (place) => shell.openPath(place), onFolder: () => { if (readsFolder) watch.start(); } };
}
