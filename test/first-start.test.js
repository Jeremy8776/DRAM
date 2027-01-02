/** The first page: it lists what is here, prefers nobody, and does nothing before the user presses a button. */
import assert from 'node:assert/strict';
import test from 'node:test';

import { firstChoice, readyText } from '../runtime/renderer/modules/first-start-text.js';
import { cannotRun, runInElectron } from './helpers/electron-run.mjs';

const engine = (id, isAvailable = true) => ({ id, name: id.toUpperCase(), isAvailable });

test('DRAM chooses for the user only when there is one agent', () => {
    assert.equal(firstChoice([engine('a'), engine('b')], null, null), null);
    assert.equal(firstChoice([engine('a', false), engine('b')], null, null), 'b');
    assert.equal(firstChoice([engine('a'), engine('b')], null, 'b'), 'b', 'the one in use');
    assert.equal(firstChoice([engine('a'), engine('b')], 'a', 'b'), 'a', "the user's own choice comes first");
    assert.equal(firstChoice([engine('a', false), engine('b'), engine('c')], 'a', 'a'), null, 'a choice that is gone');
    assert.equal(firstChoice([], null, null), null);
});

test('it says what is missing, by the names that the agents give themselves', () => {
    assert.match(readyText([engine('a', false)]), /found no agent/);
    assert.match(readyText([]), /found no agent/);
    assert.equal(readyText([engine('a')]), '');
    assert.match(readyText([engine('a'), engine('b', false), engine('c', false)]), /talk to B and C/);
});

test('a new user chooses an agent and a folder, or leaves it for later', { skip: cannotRun }, async () => {
    const seen = await runInElectron('first-start-electron.mjs');
    const { opened, unchosen, added, agents, usedThere, folder, failed, started, again, closed, onlyOne, later, none } = seen;
    assert.deepEqual(opened.agents, ['One', 'Two <b>x</b>'], 'text stays text');
    assert.equal(opened.chosen, null, 'DRAM prefers none of the two');
    assert.deepEqual([opened.open, opened.isBehindOff, opened.focus, opened.over], [true, true, 'first-start', 0]);
    assert.deepEqual(opened.buttons, ['Find more agents...', 'Add a model server...', 'Choose another...', 'Set up later', 'Start']);
    assert.match(opened.note, /Three/);
    assert.deepEqual(opened.asked, [], 'it starts nothing, and does not ask the public list');
    assert.match(unchosen.status, /Choose one first/);
    assert.deepEqual(added.asked, []);

    assert.equal(agents.isDialogOnTop, true, 'the Agents window is above the page');
    assert.equal(usedThere.chosen, 'two', 'the choice in the Agents window counts here');
    assert.equal(folder.chosen, 'two');
    assert.equal(failed.status, 'It did not start, so nothing changed. It has no key.');
    assert.equal(failed.open, true);
    assert.deepEqual([started.isBehindOff, started.focus], [false, 'message-input']);
    assert.deepEqual(started.asked, [['agents list'], ['set', 'settings.workspacePath', 'D:/work'], ['switch', 'one'], ['switch', 'one'], ['set', 'dram.onboardingComplete.dev', true]]);

    assert.equal(again.chosen, 'one');
    assert.ok(again.buttons.includes('Close'));
    assert.equal(closed.asked.filter(([what]) => what === 'switch').length, 2);
    assert.equal(onlyOne.chosen, 'two');
    assert.equal(later.asked.filter(([what]) => what === 'switch').length, 2, 'later means later');
    assert.deepEqual([none.agents, none.chosen], [[], null]);
    assert.deepEqual(seen.problems, []);
});
