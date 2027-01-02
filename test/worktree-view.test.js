/** What the user reads about separate copies. */
import assert from 'node:assert/strict';
import test from 'node:test';

import { reviewRemark } from '../runtime/renderer/modules/handover-text.js';
import { aboutFile, ABOUT, bringBackText, withCopyWords, workText } from '../runtime/renderer/modules/worktree-text.js';

const file = (path, state, more = {}) => ({ path, kind: 'changed', added: 1, removed: 1, state, ...more });
const work = (more = {}) => ({ id: 'w', project: 'C:\\p', files: [], commits: 0, outOfReach: [], hasWork: false, isShared: false, seen: 's', ...more });

test('the user is told that a copy is not a sandbox', () => assert.match(ABOUT, /not a sandbox/));

test('what would be lost is counted, without what the project has already', () => {
    assert.equal(workText(work({ files: [file('a', 'as-left')] })), '');
    assert.equal(workText(work({ files: [file('a', 'undone'), file('b', 'as-left')] })), '1 file with changes that the project does not have');
    assert.equal(workText(work({ files: [file('a', 'later'), file('b', 'undone')], commits: 1, outOfReach: ['big.bin'] })),
        '2 files with changes that the project does not have, 1 commit that no branch holds and 1 file that DRAM cannot compare');
});

test('work can be brought back only when every file fits', () => {
    const good = bringBackText(work({ files: [file('a', 'undone'), file('b', 'as-left')] }));
    assert.deepEqual([good.canBring, good.message], [true, '1 file will change in C:\\p. Nothing is committed, so you can look at it there first.']);
    for (const state of ['later', 'blocked']) {
        const stuck = bringBackText(work({ files: [file('a', 'undone'), file('b', state)] }));
        assert.equal(stuck.canBring, false);
        assert.match(stuck.message, /^1 file changed in the project too, so DRAM writes nothing/);
    }
    assert.deepEqual([bringBackText(work()).canBring, bringBackText(work({ files: [file('a', 'as-left')] })).canBring], [false, false]);
    assert.match(bringBackText(work({ commits: 2, outOfReach: ['big.bin'] })).notes.join('\n'), /2 commits stay in the copy.*\n.*\nbig\.bin/);
});

test('each file says what happens to it', () => {
    assert.equal(aboutFile(file('a', 'undone')), '+1 -1');
    assert.equal(aboutFile(file('a', 'later', { kind: 'added' })), 'new, +1 -1, changed in the project too');
    assert.equal(aboutFile(file('a', 'blocked', { added: null, why: 'It is a link.' })), 'not text, It is a link.');
});

test('the words about the copy go in and out of the text, and the changes of the user stay', () => {
    const text = 'Review this.\n\nMy own words.';
    const inCopy = withCopyWords(text, true);
    assert.match(inCopy, /^Review this\.\n\nYou work in a separate copy.*\n\nMy own words\.$/);
    assert.equal(withCopyWords(inCopy, true), inCopy);
    assert.equal(withCopyWords(inCopy, false), text);
    assert.ok(withCopyWords('One line', true).endsWith('\n\nOne line'));
});

test('a review in a copy does not say that the own folder changed', () => {
    assert.match(reviewRemark({ files: 2 }, true), /^2 files changed during this review, in its separate copy/);
    assert.equal(reviewRemark({ files: 0 }, true), '');
    assert.equal(reviewRemark({ files: 0, problem: 'No git.' }, true), '');
});
