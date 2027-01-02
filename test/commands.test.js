/** The pure parts beside the message box: commands, the order of options, what fits, and who asks first. */
import assert from 'node:assert/strict';
import { register } from 'node:module';
import test from 'node:test';

import './helpers/fake-page.mjs';

register('./helpers/app-paths.mjs', import.meta.url);
Object.assign(globalThis.window, { dram: { socket: { send() { } }, util: {}, storage: { get: async () => null } } });

const { commandWaiting, matchCommands } = await import('../runtime/renderer/modules/commands.js');
const { canChange, countFitting, labelOf, orderOptions, rowsOf } = await import('../runtime/renderer/modules/option-rows.js');
const { readMeter } = await import('../runtime/renderer/components/context-meter.js');
const { actsUnasked, saysUnasked } = await import('../runtime/shared/session-options.js');

const command = (name, hint = '') => ({ name, description: '', hint });
const option = (id, category = null, extra = {}) => ({ id, name: id, description: '', category, value: 'a', choices: [{ value: 'a', name: 'A', description: '', group: '' }, { value: 'b', name: 'B', description: '', group: '' }], ...extra });

test('a slash finds commands by name, the exact one first', () => {
    const all = [command('plan-all'), command('Plan'), command('explain'), command('web')];
    const found = (text, commands = all) => matchCommands(text, commands).map(({ name }) => name);
    assert.deepEqual(found('/'), ['plan-all', 'Plan', 'explain', 'web'], "the agent's own order");
    assert.deepEqual(found('/plan'), ['Plan', 'plan-all']);
    assert.deepEqual(found('/pla'), ['plan-all', 'Plan', 'explain']);
    for (const text of ['', 'plan', ' /plan', '/plan now', '/plan ', '/home/me', '/plan\n']) assert.deepEqual(found(text), [], JSON.stringify(text));
    assert.deepEqual(found('/', []), [], 'no commands, so it is ordinary text');
});

test('a command waits for its input until something is typed', () => {
    const all = [command('web', 'query'), command('plan')];
    assert.equal(commandWaiting('/web ', all).name, 'web');
    for (const text of ['/web', '/web x', '/plan ', '/webs ', '']) assert.equal(commandWaiting(text, all), null, text);
});

test("the model comes first, and the rest keeps the agent's order, with known kinds together", () => {
    const options = [option('x', '_odd'), option('policy', 'mode'), option('y'), option('fast', 'speed'), option('mode'), option('size', 'model_config'), option('engine', 'model'), option('z', 'new_kind')];
    assert.deepEqual(orderOptions(options).map(({ id }) => id), ['engine', 'size', 'fast', 'x', 'policy', 'mode', 'y', 'z']);
    assert.deepEqual(orderOptions([]), []);
});

test('an option shows its name when its value alone is not clear', () => {
    assert.deepEqual(labelOf(option('m', 'mode')), { name: '', value: 'A' });
    assert.deepEqual(labelOf(option('Size', 'model_config')), { name: 'Size', value: 'A' });
    assert.deepEqual(labelOf(option('Fast', 'speed', { value: true, choices: [] })), { name: 'Fast', value: 'on' });
    assert.deepEqual(labelOf(option('m', 'mode', { value: 'gone' })), { name: '', value: 'gone' });
});

test('a menu has a row for each value, and an option with one value has no menu', () => {
    const only = option('only', null, { choices: [{ value: 'a', name: 'A', description: '', group: '' }] });
    const fast = option('fast', null, { value: false, choices: [], description: 'Quicker' });
    const grouped = option('m', null, { choices: [{ value: 'a', name: 'A', description: '', group: 'New' }, { value: 'b', name: 'B', description: '', group: '' }] });
    assert.deepEqual([only, fast, grouped].map(canChange), [false, true, true]);
    const rows = rowsOf([only, fast, grouped], true);
    assert.deepEqual(rows.map(({ optionId, value, group, isSelected }) => [optionId, value, group, isSelected]),
        [['fast', true, 'fast', false], ['fast', false, 'fast', true], ['m', 'a', 'm: New', true], ['m', 'b', 'm', false]]);
    assert.equal(rowsOf([grouped])[0].group, 'New');
});

test('what does not fit leaves room for "More"', () => {
    assert.equal(countFitting([50, 50, 50], 4, 158, 40), 3);
    assert.equal(countFitting([50, 50, 50], 4, 157, 40), 2);
    assert.equal(countFitting([50, 50, 50], 4, 147, 40), 1);
    assert.equal(countFitting([50, 50, 50], 4, 10, 40), 0);
    assert.equal(countFitting([], 4, 10, 40), 0);
});

test('the meter is hidden without a size, and warns when it is nearly full', () => {
    assert.equal(readMeter(null), null);
    assert.equal(readMeter(undefined), null);
    assert.deepEqual([0, 79, 80, 95, 130].map((used) => Object.values(readMeter({ used, size: 100 }))),
        [[0, 0, ''], [79, 79, ''], [80, 80, 'high'], [95, 95, 'full'], [130, 100, 'full']]);
});

test("an agent's own words tell whether it asks first", () => {
    for (const words of ['Edits files without asking for approval', 'Skips all permission prompts', 'Auto-approves all tools', 'Automatically accepts edits',
        "Don't ask", 'dontAsk', 'bypassPermissions', 'YOLO', 'No approval needed', 'Does not require confirmation', 'Skip confirmation prompts and act autonomously',
        'No sandbox and runs without asking', 'Full Access']) assert.equal(saysUnasked(words), true, words);
    for (const words of ['Ask', 'Request permission before making any changes', 'Approval is required to edit files', 'Never edits files without asking',
        'Does not run commands without your approval', 'Cannot modify files or execute commands', 'Has no permission to edit files', 'Does not edit files but asks questions',
        'Write and modify code with full tool access', '']) assert.equal(saysUnasked(words), false, words);
});

test('only an option that decides what the agent may do is marked, and only for its value', () => {
    const choices = [{ value: 'a', name: 'Ask', description: '', group: '' }, { value: 'b', name: 'Free', description: 'Never asks.', group: '' }];
    assert.deepEqual([actsUnasked(option('x', 'mode', { choices })), actsUnasked(option('x', 'mode', { choices }), 'b')], [false, true]);
    assert.equal(actsUnasked(option('x', 'model', { choices, value: 'b' })), false);
    assert.equal(actsUnasked(option('model', null, { choices, value: 'b' })), false);
    const brave = (value) => option('brave', null, { value, choices: [], description: 'Skip confirmation prompts' });
    assert.deepEqual([actsUnasked(brave(true)), actsUnasked(brave(false)), actsUnasked(option('x', 'mode', { choices, value: 'gone' }))], [true, false, false]);
});
