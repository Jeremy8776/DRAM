/** A folder for a chat, a place for DRAM's copies of it, and a recorder that works there. Uses the real git. */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { TurnRecorder } from '../../runtime/main/checkpoints/turn-recorder.js';

export async function makeFolder(t, files = {}) {
    const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dram-copies-')));
    /** What works in the folder, and has to stop before it can be removed. */
    const stops = [];
    t.after(async () => {
        for (const stop of stops) await stop();
        await fs.rm(root, { recursive: true, force: true, maxRetries: 5 });
    });
    const folder = path.join(root, 'work');
    await fs.mkdir(folder);
    const write = async (changes, place = folder) => {
        for (const [name, content] of Object.entries(changes)) {
            const file = path.join(place, name);
            if (content === null) { await fs.rm(file, { recursive: true }); continue; }
            await fs.mkdir(path.dirname(file), { recursive: true });
            await fs.writeFile(file, content);
        }
    };
    const read = (name) => fs.readFile(path.join(folder, name), 'utf8').catch((err) => err.code);
    await write(files);

    const news = [];
    const options = { isOn: true, folders: {} };
    const makeRecorder = (extra = {}) => new TurnRecorder({
        place: path.join(root, 'data', 'copies'), data: path.join(root, 'data'), home: path.join(root, 'home'), env: process.env,
        getFolder: async (chatId) => options.folders[chatId] ?? folder,
        isOn: () => options.isOn, send: (each) => news.push(each), tellCopying: () => { }, debugLog: () => { }, ...extra
    });
    const recorder = makeRecorder();
    /** One turn of an agent that does this. */
    const turn = async (id, work, { chatId = 'a', by = recorder } = {}) => {
        await by.before(chatId, id);
        await (typeof work === 'function' ? work() : write(work));
        await by.after(id);
    };
    const states = async (id, chatId = 'a') => Object.fromEntries((await recorder.show(chatId, id)).files.map((file) => [file.path, file.state]));
    return { stops, root, folder, write, read, news, options, recorder, makeRecorder, turn, states };
}
