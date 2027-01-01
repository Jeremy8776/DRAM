import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { pickFromLastFolder } from '../runtime/main/ipc/picker-folder.js';

const folder = path.resolve('one', 'two');
const file = path.join(folder, 'a.txt');

/** Storage in memory, and a picker that records what it was asked for. */
function setup(result, saved = {}) {
    const asked = [];
    const storage = { get: async (key) => saved[key], set: async (key, value) => { saved[key] = value; } };
    return { asked, saved, pick: (options) => pickFromLastFolder(async (given) => { asked.push(given); return result; }, storage, options) };
}

test('opens where the user last chose something', async () => {
    const { asked, pick } = setup({ canceled: false, filePaths: [file] });
    await pick({ properties: ['openFile'] });
    await pick({ properties: ['openFile'] });
    assert.deepEqual(asked, [{ properties: ['openFile'], defaultPath: undefined }, { properties: ['openFile'], defaultPath: folder }]);
});

test('a folder that the caller names comes first', async () => {
    const { asked, pick } = setup({ canceled: true, filePaths: [] }, { 'window.pickerFolder': folder });
    await pick({ defaultPath: 'elsewhere' });
    assert.equal(asked[0].defaultPath, 'elsewhere');
});

test('a cancelled picker changes nothing', async () => {
    const { saved, pick } = setup({ canceled: true, filePaths: [] }, { 'window.pickerFolder': folder });
    await pick(undefined);
    assert.deepEqual(saved, { 'window.pickerFolder': folder });
});

test('a storage failure does not lose the choice', async () => {
    const broken = async () => { throw new Error('disk full'); };
    const result = await pickFromLastFolder(async () => ({ canceled: false, filePaths: [file] }), { get: broken, set: broken }, {});
    assert.deepEqual(result.filePaths, [file]);
});
