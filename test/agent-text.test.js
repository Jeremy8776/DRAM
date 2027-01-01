/** The words of the Agents window. */
import assert from 'node:assert/strict';
import test from 'node:test';

import { commandText, findOffers, knownText, newerText, listText, notFoundText, offerState, plainError, reportRows, sizeText } from '../runtime/renderer/modules/agent-text.js';

const report = { testedAt: '2027-01-01T12:00:00.000Z', name: '', version: '', images: false, reopens: 'no', webTools: false, needsSignIn: null, signIn: [] };
const offer = { id: 'a', name: 'Alpha', version: '2.0.0', description: 'Writes code', launch: null, source: { kind: 'npm' }, addedVersion: null };

test('the command shows every argument and variable, and where each one ends', () => {
    assert.equal(commandText({ program: 'C:\\My Apps\\a.exe', args: ['acp', 'two words', ''], env: { KEY: 'a b' } }), 'KEY="a b"\n"C:\\My Apps\\a.exe" acp "two words" ""');
});

test('a report says what is not known, and never turns it into a no', () => {
    const rows = Object.fromEntries(reportRows(report));
    assert.equal(rows['Calls itself'], 'It gives no name');
    assert.equal(rows['Needs a sign-in'], 'It does not say');
    const signIn = [{ name: 'Web', description: 'Opens a page' }, { name: 'Key', description: '' }];
    const other = Object.fromEntries(reportRows({ ...report, name: 'A', version: '1', needsSignIn: true, signIn }));
    assert.deepEqual([other['Calls itself'], other['Ways to sign in']], ['A 1', 'Web: Opens a page\nKey']);
});

test('each agent says where it stands', () => {
    const known = { isAvailable: true, added: null };
    assert.equal(knownText(known), 'Ready');
    assert.equal(knownText({ ...known, isAvailable: false }), 'Not found on this computer');
    assert.equal(knownText({ ...known, added: { version: '1.0', report: { ...report, needsSignIn: true } } }), 'Added by you, not checked by DRAM · version 1.0 · Needed a sign-in when it was tested');
    assert.match(knownText({ ...known, added: { version: '1.0', report }, newer: { offerId: 'a', version: '2.0.0' } }), /version 1\.0 · 2\.0\.0 is out$/);
    assert.match(newerText({ ...offer, addedVersion: '1.0.0' }), /^Alpha 2\.0\.0 is out\. You have 1\.0\.0/);
    const states = [{}, { addedVersion: '2.0.0' }, { addedVersion: '1.0.0' }, { addedVersion: '' }, { launch: {} }, { source: null }].map((each) => offerState({ ...offer, ...each }));
    assert.deepEqual(states, ['', 'Added', 'Added, 2.0.0 is out', 'Added', 'On this computer', 'Not for this computer']);
});

test('a missing program is not the same as a missing app', () => {
    const text = notFoundText('Alpha');
    assert.match(text, /command-line program of Alpha/);
    assert.match(text, /desktop app with the same name does not count/);
    assert.doesNotMatch(text, /on this computer/);
});

test('an old list says how old it is, and no list says what still works', () => {
    const view = { offers: [offer], skipped: 0, source: 'live', updatedAt: '2027-01-01T12:00:00.000Z', error: null };
    assert.equal(listText(view), '1 agent from the public ACP registry. DRAM has not checked them.');
    assert.match(listText({ ...view, source: 'saved', error: 'No network.', skipped: 2 }), /2 more could not be read and are left out\. This list is from 01\/01\/2027, \d\d:00\. No network\./);
    assert.equal(listText({ ...view, source: 'none', error: 'No network.' }), 'No network. You can still use your own command.');
});

test('the search needs every word, in any place', () => {
    assert.equal(findOffers([offer], 'CODE alph').length, 1);
    assert.equal(findOffers([offer], 'code beta').length, 0);
    assert.equal(findOffers([offer], ' ').length, 1);
});

test('sizes and errors are plain', () => {
    assert.deepEqual([sizeText(900), sizeText(132_600_000)], ['1 kB', '132.6 MB']);
    assert.equal(plainError(new Error("Error invoking remote method 'agents:test': Error: It broke.")), 'It broke.');
});
