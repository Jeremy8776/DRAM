/**
 * Moves the choices about the list of chats from DRAM's own settings, where they were up to 0.1.11-dev14, to the
 * user's layout. It does so once, and tries again at the next start when the file cannot be written.
 */
import { NORMAL_LAYOUT } from '../../shared/layout.js';
import type { Layout } from '../../shared/layout.js';
import type { UserFile } from './user-file.js';

const FOLDED = 'interface.chatListFolded';
const WIDTH = 'interface.chatListWidth';

interface Settings {
  get(key: string): unknown;
  delete(key: string): Promise<unknown>;
}

export async function moveChatList(layout: Pick<UserFile<Layout>, 'state' | 'save'>, settings: Settings): Promise<void> {
  const [folded, width] = [settings.get(FOLDED), settings.get(WIDTH)];
  const { readsFile, mistake, value } = layout.state();
  if ((folded ?? width ?? null) === null || !readsFile || mistake) return;
  // What the file says already is newer.
  const part = {
    ...(folded === true && value.chatList ? { chatList: false } : {}),
    ...(typeof width === 'number' && width !== NORMAL_LAYOUT.chatListWidth && value.chatListWidth === NORMAL_LAYOUT.chatListWidth ? { chatListWidth: width } : {})
  };
  if (Object.keys(part).length) await layout.save(part);
  await settings.delete(FOLDED);
  await settings.delete(WIDTH);
}
