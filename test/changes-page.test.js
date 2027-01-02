/** The review view in a real window: a part goes back where the user reads, a tick folds a file, and all turns are one change. */
import assert from 'node:assert/strict';
import test from 'node:test';

import { cannotRun, runInElectron } from './helpers/electron-run.mjs';

test('the user undoes a part, ticks files and looks at all turns', { skip: cannotRun }, async () => {
    const seen = await runInElectron('changes-page-electron.mjs');
    const { opened, partUndone, wholeAsked, putBack, ticked, all, allTicked, newest } = seen;
    assert.deepEqual(opened.files, [['long.txt', '+3 -3', false, true], ['z.txt', '+1 -1', false, true]]);
    assert.deepEqual([opened.count, opened.actions, opened.turns], ['You looked at 0 of 2 files.', ['Undo this turn'], ['Today, 2 files']]);
    assert.deepEqual(opened.parts, ['Undo this part', 'Undo this part', 'Undo this part']);

    assert.deepEqual(partUndone.parts, ['Undo this part', 'undonePut this part back', 'Undo this part']);
    assert.deepEqual([partUndone.files[0][1], partUndone.actions, partUndone.dialog], ['+3 -3, partly undone', ['Undo this turn', 'Put back (1 file)'], null]);
    assert.ok(seen.before.scroll > 100, 'the user had scrolled');
    assert.ok(Math.abs(partUndone.at - seen.before.at) < 4, `the part stays where it was on screen: ${seen.before.at}, ${partUndone.at}`);
    assert.ok(seen.isPartBack);

    assert.doesNotMatch(wholeAsked.dialog, /are lost/, 'there is nothing of the user in it');
    assert.ok(seen.isWholeBack);
    assert.equal(putBack.files[0][1], '+3 -3, partly undone');
    assert.deepEqual(ticked.files[0], ['long.txt', '+3 -3, partly undone', true, false], 'it folds');

    assert.deepEqual(all.turns, ['All 2 turns of this chat', 'Today, 1 file', 'Today, 2 files']);
    assert.deepEqual([all.actions[0], all.count], ['Undo all turns', 'You looked at 1 of 2 files.']);
    assert.equal(allTicked.count, 'You looked at all 2 files.');
    assert.deepEqual([newest.files, newest.count], [[['z.txt', '+1 -1', true, false]], 'You looked at the file.']);
    for (const [name, { over = [] }] of Object.entries(seen)) assert.deepEqual(over, [], `${name} fits in the panel`);
});
