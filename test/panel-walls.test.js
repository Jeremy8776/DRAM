/** What a panel cannot do, seen in a real browser. A panel is code that nobody checked. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { cannotRun, runInElectron } from './helpers/electron-run.mjs';

test('panels in Electron', { skip: cannotRun, concurrency: true }, async (t) => {
    await Promise.all([
        t.test('nothing gets out of a panel without a power', async () => {
            const { out, moves, arrived, opened, names, refused, processes, ...seen } = await runInElectron('panel-electron.mjs');
            assert.deepEqual(arrived, [], 'nothing came to a server outside: no request, socket or call');
            assert.deepEqual(names, [], 'no name was looked up');
            assert.deepEqual(opened, [], 'nothing was opened in the browser of the user');
            for (const name of ['fetch', 'app', 'otherPanel', 'file', 'socket', 'module', 'transport', 'storage', 'microphone', 'place', 'notice', 'clipboard', 'readChat', 'network', 'save']) assert.match(out[name], /^refused/, name);
            assert.deepEqual([out.bridge, out.parent, out.window, out.origin, out.powers], ['got undefinedundefinedundefined', 'got true', 'got null', 'null', 'got ']);
            assert.deepEqual(moves, Object.fromEntries(Object.keys(moves).map((name) => [name, 'object'])), 'it stays where it is');
            assert.equal(Object.keys(moves).length, 7);
            assert.notEqual(processes[0], processes[1], 'one that hangs does not stop DRAM');
            assert.deepEqual(refused, { made: 0, notes: 4 }, 'no other page can be shown in the place of a panel');

            // What must work, or the rest would prove nothing.
            assert.deepEqual([out.ownFile, seen.ownModule, out.submitEvent, out.color], ['got {"mine":1}', 'mine', true, 'rgb(1, 2, 3)']);
            assert.equal(seen.withoutYes, 'This panel needs your yes first.');
            assert.match(seen.bare, /has not given this panel the power/);
            assert.deepEqual(seen.allowed.slice(0, 3), ['{"title":"Secret plan","messages":[]}', 'done', '{"a":1}']);
            assert.match(seen.allowed[3], /has not asked for the power "network:example\.com"/);
            assert.match(seen.takenBack, /has not given this panel the power/);
            assert.equal(seen.newLook, 'rgb(9, 9, 9),1', 'it follows the theme');
            assert.equal(seen.zoom[1] / seen.zoom[0], 1.5, 'it follows the size of everything');
            assert.deepEqual(seen.closed, [null, null, null]);
        }),
        t.test('the user is asked, sees what it is about, and can go back', async () => {
            const seen = await runInElectron('panel-page-electron.mjs');
            const isAsked = ({ text, pages }) => pages === 0 && text.includes('Allow');
            const isShown = ({ text, pages }) => pages === 1 && !text.includes('Allow');
            assert.deepEqual(seen.problems, []);
            assert.ok(seen.ids.includes('panel-notes'));
            assert.ok(isAsked(seen.asked) && seen.noPageYet, 'nothing of it runs before the answer');
            assert.ok(seen.asked.text.some((each) => each.startsWith('Read the chat')));
            assert.equal(seen.asked.focus, 'panel-place', 'a stray Enter allows nothing');
            assert.ok(isShown(seen.allowed));
            assert.deepEqual(seen.chat, { title: 'Plan', messages: [{ from: 'you', text: 'Hello' }, { from: 'agent', text: 'Hi' }] });
            assert.deepEqual([seen.message, seen.news], ['Mine\n\nFrom the panel', 1]);
            assert.equal(seen.shortcut.focus, 'other', 'DRAM’s shortcuts work in a panel');
            assert.equal(seen.left.focus, 'BUTTON:Close Notes', 'F6 leads out of it');
            assert.ok(isShown(seen.mistake) && seen.mistake.text.some((each) => /last good ones stay/.test(each)));
            assert.ok(isAsked(seen.changed) && seen.changed.text.some((each) => /changed\. Allow it again/.test(each)));
            assert.equal(seen.changed.focus, 'panel-place');
            assert.ok(isShown(seen.bare));
            assert.match(seen.bareChat, /has not given/);
            assert.ok(isAsked(seen.askedAgain));
            assert.deepEqual([seen.closed.isOpen, seen.closed.pages], [false, 0]);
            assert.ok(isAsked(seen.again) && isShown(seen.allowedAgain) && isAsked(seen.takenBack));
            assert.equal(seen.removed.isOpen, false);
            assert.ok(isAsked(seen.example) && isShown(seen.exampleRuns));
            assert.deepEqual(seen.exampleSaved, ['Saved', { text: 'Milk' }]);

            const [first, dragged, restarted, reset, closed] = seen.edges;
            assert.ok(first.isThere && first.panel > 320, 'an open panel has an edge to drag');
            assert.deepEqual([seen.duringDrag, seen.layout], [null, { panelWidth: first.panel + 100 }], 'saved once, at the end');
            assert.deepEqual([dragged.panel, dragged.says, restarted.panel], [first.panel + 100, String(first.panel + 100), first.panel + 100]);
            assert.ok(isShown(seen.afterRestart), 'the panel is open again, with the yes that it had');
            assert.notEqual(seen.afterRestart.focus, 'panel-place', 'it does not take the keyboard');
            assert.equal(reset.panel, first.panel);
            assert.deepEqual([closed.isThere, seen.open], [false, null]);
        })
    ]);
});
