/** DRAM IPC - The look of DRAM: the user's themes and its own. The interface names a theme, never a file. */
import type { ThemeOverview } from '../../shared/types/themes.js';
import { validateString } from '../ipc-validation.js';
import type { Themes } from '../themes/themes.js';

const MAX_ID = 300;

export interface ThemeHandlerDeps {
  themes: Themes;
  /** Opens a file or folder in the user's own program. Gives the problem as text, or an empty text. */
  open(place: string): Promise<string>;
  /** The folder is there now, so it can be watched. */
  onFolder(): void;
}

export function registerThemeHandlers(ipc, { themes, open, onFolder }: ThemeHandlerDeps) {
  const readId = (value: unknown): string => validateString(value, MAX_ID);
  const show = async (place: string) => {
    onFolder();
    const problem = await open(place);
    if (problem) throw new Error(problem);
  };

  ipc.handle('themes:list', async (): Promise<ThemeOverview> => {
    await themes.reload();
    return themes.overview();
  });
  ipc.handle('themes:try', async (_event, id) => themes.try(id === null ? null : readId(id)));
  ipc.handle('themes:choose', async (_event, id) => themes.choose(readId(id)));
  ipc.handle('themes:reset', async () => themes.reset());
  ipc.handle('themes:copy', async (_event, id) => show(await themes.copy(readId(id))));
  ipc.handle('themes:openFile', async (_event, id) => show(themes.fileOf(readId(id))));
  ipc.handle('themes:openFolder', async () => show(await themes.makeFolder()));
}
