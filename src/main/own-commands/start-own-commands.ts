/** Connects the user's own commands to their folder and to DRAM's page. */
import { shell } from 'electron';
import os from 'os';
import path from 'path';
import type { OwnCommandHandlerDeps } from '../ipc/own-commands.js';
import { FolderWatch } from '../themes/watch-folder.js';
import { OwnCommands } from './own-commands.js';

export async function startOwnCommands({ windowManager, readsFolder, debugLog }): Promise<OwnCommandHandlerDeps> {
  const folder = path.join(os.homedir(), '.dram', 'commands');
  const commands = new OwnCommands({ folder, readsFolder, onChange: (overview) => windowManager.sendToRenderer('ownCommands:changed', overview) });
  const tell = (err: Error) => debugLog('[Commands] Reading failed:', err.message);
  await commands.start().catch(tell);
  const watch = new FolderWatch(folder, () => { commands.reload().catch(tell); }, debugLog);
  const onFolder = () => { if (readsFolder) watch.start(); };
  onFolder();
  return { commands, open: (place) => shell.openPath(place), putAway: (place) => shell.trashItem(place), onFolder };
}
