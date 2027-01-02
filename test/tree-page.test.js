/** The tree of chats and branching in a real window: a press goes to a message, and a branch sends what was on screen. */
import assert from 'node:assert/strict';
import test from 'node:test';

import { cannotRun, runInElectron } from './helpers/electron-run.mjs';

test('the user jumps back to a message and branches from it', { skip: cannotRun }, async () => {
    const seen = await runInElectron('tree-page-electron.mjs');
    const { drawn, tree, jumped, other, asking, empty, sent, fromTree } = seen;
    assert.equal(drawn.buttons, 6, 'every message has the button');
    assert.ok(drawn.messages[2][1] < 0, 'the chat is at its end');

    assert.deepEqual(tree.tree.map(([words]) => words), ['DoorsONE', 'First', 'Other wayBranch · ONE', 'Other way', 'Second <b>bold</b>', 'Third']);
    assert.ok(tree.tree[2][1] > tree.tree[1][1], 'a branch stands further in than the turn it came from');
    assert.deepEqual(tree.tree.map(([, , isCurrent]) => isCurrent), ['true', null, null, null, null, null]);
    assert.match(tree.status, /^2 chats/);

    assert.deepEqual(jumped.found, ['Second <b>bold</b>'], 'text stays text');
    assert.ok(Math.abs(jumped.messages[2][1]) < 30, `it is at the top: ${jumped.messages[2][1]}`);
    assert.deepEqual(other.messages.map(([words]) => words), ['Other way', 'Fine'], "the user's own words stand in the chat");
    assert.deepEqual(other.told, ['HISTORY\n\nThe user asks now:\n\nOther way']);

    assert.deepEqual(asking.dialog, { title: 'Branch from here', request: 'Second <b>bold</b>', told: 'HISTORY of 1', focus: 'mono-input branch-request', status: '' });
    assert.equal(empty.dialog.status, 'Write what you ask first.');
    assert.equal(empty.asked.length, 1, 'nothing was started');
    assert.deepEqual(sent.asked.slice(1), [
        ['start', 'a', 'branch', 'one', { inNewWorktree: false, withImages: false, withCheck: false, at: 1, request: 'In blue' }],
        ['send', 'HISTORY of 1\n\nThe user asks now:\n\nIn blue']
    ]);
    assert.equal(sent.messages[0][0], 'In blue');
    assert.deepEqual([fromTree.dialog.request, fromTree.dialog.told], ['Second <b>bold</b>', 'HISTORY of 1'], 'after the first answer is before the second request');
    for (const [name, { over = [] }] of Object.entries(seen)) assert.deepEqual(over, [], `${name} fits in the panel`);
    assert.deepEqual(seen.problems, []);
});
