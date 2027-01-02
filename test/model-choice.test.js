/** The model in Settings: what was saved stays what is shown, whatever the agent lists. */
import assert from 'node:assert/strict';
import { register } from 'node:module';
import test from 'node:test';

import './helpers/fake-page.mjs';

register('./helpers/app-paths.mjs', import.meta.url);
const { selectModel } = await import('../runtime/renderer/modules/settings.js');
const { renderModelOptions } = await import('../runtime/renderer/components/settings/utils.js');

/** The stand-in for the page keeps the words of an element as HTML. */
const wordsOf = ({ textContent, innerHTML }) => textContent ?? innerHTML;

/** As a select in a browser: a value that no option has becomes empty. */
function makeSelect(...values) {
    let chosen = values[0] ?? '';
    return {
        options: values.map((value) => ({ value, textContent: value })),
        prepend(option) { this.options.unshift(option); },
        get value() { return chosen; },
        set value(value) { chosen = this.options.some((each) => each.value === value) ? value : ''; }
    };
}

test('a saved model is chosen, also when it was saved without its provider', () => {
    const select = makeSelect('a/one', 'b/two');
    selectModel(select, 'two');
    assert.equal(select.value, 'b/two');
    assert.equal(select.options.length, 2);
});

test('a saved model that the agent does not list is shown as it is, and never turns into the first one', () => {
    const select = makeSelect('a/one', 'b/two');
    selectModel(select, 'c/mine');
    selectModel(select, 'c/mine');
    assert.equal(select.value, 'c/mine');
    assert.deepEqual(select.options.map(wordsOf), ['c/mine (not in the list of the agent)', 'a/one', 'b/two']);
});

test('without a choice of the user, no model looks chosen', () => {
    const select = makeSelect('a/one');
    selectModel(select, '');
    selectModel(select, null);
    assert.equal(select.value, '');
    assert.deepEqual(select.options.map(wordsOf), ['The agent chooses', 'a/one']);
});

test('no list is no list', () => {
    assert.match(renderModelOptions([]), /^<option value="">[^<]*<\/option>$/);
});
