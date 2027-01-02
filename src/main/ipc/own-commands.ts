/** DRAM IPC - The commands that the user wrote. The interface names a command, never a file. */
import type { OwnCommandOverview } from '../../shared/types/own-commands.js';
import { validateString } from '../ipc-validation.js';
import type { OwnCommands } from '../own-commands/own-commands.js';

const MAX_ID = 300;

export interface OwnCommandHandlerDeps {
  commands: OwnCommands;
  /** Opens a file or folder in the user's own program. Gives the problem as text, or an empty text. */
  open(place: string): Promise<string>;
  /** Moves a file to where the user can get it back. */
  putAway(place: string): Promise<void>;
  /** The folder can be there now, so it can be watched. */
  onFolder(): void;
}

export function registerOwnCommandHandlers(ipc, { commands, open, putAway, onFolder }: OwnCommandHandlerDeps) {
  const readId = (value: unknown): string => validateString(value, MAX_ID);
  const show = async (place: string) => {
    onFolder();
    const problem = await open(place);
    if (problem) throw new Error(problem);
  };

  ipc.handle('ownCommands:list', async (): Promise<OwnCommandOverview> => {
    // Someone else, such as the user's agent, may have made the folder.
    onFolder();
    await commands.reload();
    return commands.overview();
  });
  ipc.handle('ownCommands:make', async () => show(await commands.make()));
  ipc.handle('ownCommands:remove', async (_event, id) => commands.remove(readId(id), putAway));
  ipc.handle('ownCommands:openFile', async (_event, id) => show(commands.fileOf(readId(id))));
  ipc.handle('ownCommands:openFolder', async () => show(await commands.makeFolder()));
}
