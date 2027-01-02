/** DRAM IPC - The user's panels. The interface names a panel, never a file or a folder. */
import type { OpenedPanel, PanelOverview } from '../../shared/types/panels.js';
import { validateString } from '../ipc-validation.js';
import type { PanelGuests } from '../panels/panel-guests.js';
import type { Panels } from '../panels/panels.js';
import type { PageQuestions } from '../panels/start-panels.js';

const MAX_ID = 300;

export interface PanelHandlerDeps {
  panels: Panels;
  guests: PanelGuests;
  questions: PageQuestions;
  /** The folder of the panel that a new one starts from. */
  example: string;
  /** Opens a file or folder in the user's own program. Gives the problem as text, or an empty text. */
  open(place: string): Promise<string>;
  /** Moves a folder to where the user can get it back. */
  putAway(place: string): Promise<void>;
  /** The folder is there now, so it can be watched. */
  onFolder(): void;
}

export function registerPanelHandlers(ipc, { panels, guests, questions, example, open, putAway, onFolder }: PanelHandlerDeps) {
  const readId = (value: unknown): string => validateString(value, MAX_ID);
  const show = async (place: string) => {
    onFolder();
    const problem = await open(place);
    if (problem) throw new Error(problem);
  };

  ipc.handle('panels:list', async (): Promise<PanelOverview> => {
    await panels.reload();
    return panels.overview();
  });
  ipc.handle('panels:open', async (_event, id, version, isBare): Promise<OpenedPanel> => guests.open(readId(id), readId(version), isBare === true));
  ipc.handle('panels:close', async (_event, run) => panels.close(readId(run)));
  ipc.handle('panels:allow', async (_event, id, version) => panels.allow(readId(id), readId(version)));
  ipc.handle('panels:takeBack', async (_event, id) => panels.takeBack(readId(id)));
  ipc.handle('panels:make', async () => show(await panels.make(example)));
  ipc.handle('panels:remove', async (_event, id) => panels.remove(readId(id), putAway));
  ipc.handle('panels:openFolder', async (_event, id) => show(id === null ? await panels.makeFolder() : panels.folderOf(readId(id))));
  ipc.on('panels:answer', (_event, id, answer) => questions.answer(readId(id), answer ?? {}));
  ipc.on('panels:chatChanged', () => guests.tellChat());
}
