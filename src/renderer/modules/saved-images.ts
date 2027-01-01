/**
 * The images in saved chats. Each one is a file that main keeps, and a saved message holds only its name.
 *
 * Invariants:
 * - Words never wait for images: a chat is saved at once, and again when its images have a name.
 * - An image is read only when its message is drawn, so that many saved images do not slow the start down.
 */
const api = () => window.dram?.chats;

/** What a message shows in place of an image when there are no words with it. */
export const IMAGE_MARK = '[image]';

const ALT = 'Image in this message';

/** The messages whose images are on their way to main. */
const onTheirWay = new WeakSet<object>();

export const countImages = (meta: any): number => meta?.images?.length || meta?.savedImages || 0;

/** Gives every new image to main. True when a message has names now that it did not have before. */
export async function keepImages(chatId: string, messages: any[]): Promise<boolean> {
    const fresh = messages.map(({ meta }) => meta).filter((meta) => meta?.images?.length && !meta.imageFiles && !onTheirWay.has(meta));
    await Promise.all(fresh.map(async (meta) => {
        onTheirWay.add(meta);
        const names = await Promise.all(meta.images.map((image: string) => keepOne(chatId, image)));
        // Also when none could be kept, so that DRAM does not try again with each save.
        meta.imageFiles = names.filter(Boolean);
    }));
    return fresh.some((meta) => meta.imageFiles.length > 0);
}

async function keepOne(chatId: string, image: string): Promise<string | null> {
    try {
        return await api().keepImage(chatId, image);
    } catch (err) {
        console.error('[Chats] Could not save an image:', err?.message || err);
        return null;
    }
}

export function pictureOf(source: string): HTMLImageElement {
    const picture = document.createElement('img');
    picture.className = 'message-image';
    picture.alt = ALT;
    picture.src = source;
    return picture;
}

/** The images of a message that was saved, ready to be put on screen. Empty when it has none, or has them already. */
export async function readPictures(chatId: string, meta: any): Promise<HTMLElement[]> {
    if (meta?.images?.length || !meta?.imageFiles?.length) return [];
    const sources = await Promise.all(meta.imageFiles.map((name: string) => api().readImage(chatId, name).catch((err: any) => {
        console.error('[Chats] Could not read an image:', err?.message || err);
        return null;
    })));
    if (sources.every(Boolean)) meta.images = sources;
    return Promise.all(sources.map(async (source) => {
        const picture = source && pictureOf(source);
        // Its size must be known before it goes in, or the end of the chat would move out of view.
        if (picture && await picture.decode().then(() => true, () => false)) return picture;
        const missing = document.createElement('p');
        missing.className = 'message-image-missing';
        missing.textContent = 'An image was here. It was deleted, or DRAM cannot read it.';
        return missing;
    }));
}
