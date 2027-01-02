/** The page for what every agent gets, and the row that adds a line to the memory, in a real window (helpers/brain-page-electron.mjs). */
import assert from 'node:assert/strict';
import test from 'node:test';
import { cannotRun, runInElectron } from './helpers/electron-run.mjs';

test('one page has all that every agent gets, and a line gets into the memory only by a press', { skip: cannotRun }, async () => {
    const seen = await runInElectron('brain-page-electron.mjs');
    assert.equal(seen.proposed.reply, 'It is done.');
    assert.deepEqual(seen.proposed.rows, [['For your memory', 'You write dates as dd/mm/yyyy.', 'Add']]);
    assert.equal(seen.nothingYet, true);
    assert.deepEqual(seen.added.rows, [['For your memory', 'You write dates as dd/mm/yyyy.', 'In your memory']]);
    assert.match(seen.file, /-->\n- You write dates as dd\/mm\/yyyy\.\n$/);

    assert.deepEqual(seen.brain.heads, ['Your rules', 'Your skills', 'Your memory', 'Tool servers']);
    assert.deepEqual([seen.brain.title, seen.brain.page, seen.brain.marked], ['One brain', ['tab-brain'], ['btn-show-memory']]);
    assert.deepEqual(seen.brain.twice, [], 'no two elements have one id');
    assert.deepEqual(seen.opened, ['.dram/AGENTS.md']);
    assert.match(seen.fileAtLast, /\n- I like tea\n$/);
    assert.deepEqual([seen.settings.page, seen.settings.marked], [['tab-workspace'], ['btn-show-settings']]);
    assert.deepEqual(seen.brainFromMenu.marked, ['btn-show-memory'], 'the button follows the page');
});
