/**
 * The room that the images of all saved chats take, and deleting them without the chats.
 *
 * `image-files.ts` keeps them in `<engine or messages>/images`. Reading the folders, and not asking each store, also
 * finds the images of a model server that the user took out.
 */
import fs from 'fs/promises';
import path from 'path';

const isGone = (err: any) => err.code === 'ENOENT';

export class ImageRoom {
  private folder: string;

  constructor(chatFolder: string) {
    this.folder = chatFolder;
  }

  /** In bytes. */
  async size(): Promise<number> {
    let total = 0;
    for (const home of await this.homes()) {
      for (const name of await fs.readdir(home, { recursive: true })) {
        // A chat can be deleted while DRAM counts.
        const stat = await fs.stat(path.join(home, name)).catch((err) => { if (isGone(err)) return null; throw err; });
        if (stat?.isFile()) total += stat.size;
      }
    }
    return total;
  }

  /** The messages keep the names, so the chat can say that an image was there. */
  async deleteAll(): Promise<void> {
    for (const home of await this.homes()) await fs.rm(home, { recursive: true, force: true, maxRetries: 3 });
  }

  private async homes(): Promise<string[]> {
    const entries = await fs.readdir(this.folder, { withFileTypes: true }).catch((err) => { if (isGone(err)) return []; throw err; });
    const homes = entries.filter((each) => each.isDirectory()).map(({ name }) => path.join(this.folder, name, 'images'));
    const found = await Promise.all(homes.map((home) => fs.stat(home).then((stat) => stat.isDirectory(), () => false)));
    return homes.filter((_, i) => found[i]);
  }
}
