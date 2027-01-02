/** What an ACP agent says about its session, one update at a time. */
import assert from 'node:assert/strict';
import test from 'node:test';

import { changeRemark, describeInfo, NO_INFO, optionRequest, optionWasSet, readSetup, reduceInfo } from '../runtime/main/engine/backends/acp-session-info.js';

const select = (id, currentValue, values, extra = {}) => ({ id, name: id, type: 'select', currentValue, options: values.map((value) => ({ value, name: value.toUpperCase() })), ...extra });
const modes = { currentModeId: 'ask', availableModes: [{ id: 'ask', name: 'Ask' }, { id: 'code', name: 'Code' }] };
const shown = (info) => describeInfo(info, { images: null, isOpen: true });

test('commands, title and context are kept, and each update changes only its own part', () => {
    const updates = [
        { sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'web', description: 'Search', input: { hint: 'query' } }, { description: 'no name' }, null] },
        { sessionUpdate: 'session_info_update', title: '  Mend\nthe door ' },
        { sessionUpdate: 'usage_update', used: 10, size: 100 }
    ];
    const info = updates.reduce(reduceInfo, NO_INFO);
    assert.deepEqual(info.commands, [{ name: 'web', description: 'Search', hint: 'query' }]);
    assert.deepEqual([info.title, info.context], ['Mend the door', { used: 10, size: 100 }]);
    assert.equal(reduceInfo(info, { sessionUpdate: 'session_info_update', updatedAt: 'now' }).title, 'Mend the door', 'left out means unchanged');
    assert.equal(reduceInfo(info, { sessionUpdate: 'session_info_update', title: null }).title, null, 'null clears it');
    assert.equal(reduceInfo(info, { sessionUpdate: 'session_info_update', title: 'x'.repeat(500) }).title.length, 200);
    assert.deepEqual(NO_INFO.commands, []);
});

test('unknown and broken updates change nothing', () => {
    for (const update of [null, {}, { sessionUpdate: 'something_new' }, { sessionUpdate: 'usage_update', used: 1, size: 0 }, { sessionUpdate: 'usage_update', used: 'many', size: 5 },
        { sessionUpdate: 'available_commands_update' }, { sessionUpdate: 'current_mode_update' }]) assert.equal(reduceInfo(NO_INFO, update), NO_INFO);
    assert.deepEqual(reduceInfo(NO_INFO, { sessionUpdate: 'config_option_update' }), NO_INFO);
});

test('the model and mode are found by category, or by id when there is none', () => {
    const byCategory = readSetup(NO_INFO, { configOptions: [select('policy', 'ask', ['ask'], { category: 'mode' }), select('engine', 'big', ['big'], { category: 'model' }), select('x', 'y', ['y'], { category: '_odd' })] });
    assert.deepEqual([shown(byCategory).model, shown(byCategory).mode, shown(byCategory).options.length], [{ id: 'big', name: 'BIG' }, 'ASK', 3]);
    const byId = readSetup(NO_INFO, { configOptions: [select('model', 'gone', ['big'])] });
    assert.deepEqual([shown(byId).model, shown(byId).mode], [{ id: 'gone', name: 'gone' }, null]);
    const older = readSetup(NO_INFO, { models: { currentModelId: 'm', availableModels: [{ modelId: 'm', name: 'Model M' }] } });
    assert.deepEqual(shown(older).model, { id: 'm', name: 'Model M' });
    assert.equal(shown(NO_INFO).model, null);
});

test('choices can be in groups, and an option of an unknown type is left out', () => {
    const { options } = readSetup(NO_INFO, { configOptions: [
        { ...select('model', 'a', []), options: [{ group: 'g', name: 'Fast', options: [{ value: 'a', name: 'A' }] }] },
        { id: 'slider', name: 'Slider', type: 'range', currentValue: 3 }, { id: 'bad', type: 'boolean', currentValue: 'yes' }, null
    ] });
    assert.deepEqual(options.map(({ id }) => id), ['model']);
    assert.deepEqual(options[0].choices, [{ value: 'a', name: 'A', description: '', group: 'Fast' }]);
});

test('options win over modes, and modes alone act as an option', () => {
    const both = readSetup(NO_INFO, { modes, configOptions: [select('mode', 'code', ['ask', 'code'])] });
    assert.equal(shown(reduceInfo(both, { sessionUpdate: 'current_mode_update', currentModeId: 'ask' })).mode, 'CODE');
    const alone = readSetup(NO_INFO, { modes });
    const changed = reduceInfo(alone, { sessionUpdate: 'current_mode_update', currentModeId: 'code' });
    assert.deepEqual([shown(alone).mode, shown(changed).mode, shown(changed).options[0].choices.length], ['Ask', 'Code', 2]);
    assert.deepEqual(optionRequest(alone, 's', 'mode', 'code'), { method: 'session/set_mode', params: { sessionId: 's', modeId: 'code' } });
    assert.equal(shown(optionWasSet(alone, 'mode', 'code', {})).mode, 'Code');
    assert.equal(shown(reduceInfo(NO_INFO, { sessionUpdate: 'current_mode_update', currentModeId: 'plan' })).mode, 'plan');
});

test('an on/off option is sent as one, and the answer replaces every option', () => {
    const info = readSetup(NO_INFO, { configOptions: [select('model', 'a', ['a', 'b']), { id: 'ask', name: 'Ask', type: 'boolean', currentValue: true }] });
    assert.deepEqual(optionRequest(info, 's', 'ask', false).params, { sessionId: 's', configId: 'ask', type: 'boolean', value: false });
    assert.deepEqual(optionRequest(info, 's', 'model', 'b').params, { sessionId: 's', configId: 'model', value: 'b' });
    assert.throws(() => optionRequest(info, 's', 'missing', 'b'), /no longer offers/);
    assert.deepEqual(optionWasSet(info, 'model', 'b', { configOptions: [select('model', 'b', ['b'])] }).options.length, 1);
    assert.deepEqual(optionWasSet(info, 'model', 'b', { configOptions: [] }).options.map(({ value }) => value), ['b', true], 'an agent that answers with nothing');
});

test('a remark is made only for a change that the user did not ask for', () => {
    const option = (id, currentValue, extra) => ({ id, name: id, type: 'boolean', currentValue, ...extra });
    const info = (mode, brave, model = 'a') => readSetup(NO_INFO, { configOptions: [
        select('mode', mode, ['ask', 'code']), option('brave', brave, { description: 'Skip confirmation prompts.' }), select('model', model, ['a', 'b'])
    ] });
    const before = info('ask', false);
    assert.equal(changeRemark('A', NO_INFO, before, null), '', 'the first time is no change');
    assert.equal(changeRemark('A', before, info('ask', false, 'b'), null), '', 'another model does not change what it may do');
    assert.equal(changeRemark('A', before, info('code', false), null), 'A changed "mode" by itself, from "ASK" to "CODE".');
    assert.equal(changeRemark('A', before, info('code', false), { optionId: 'mode', value: 'code' }), '');
    assert.equal(changeRemark('A', before, info('ask', true), { optionId: 'model', value: 'b' }), 'A changed "brave" by itself, from "off" to "on". It may now act without asking you.');
    assert.equal(changeRemark('A', info('ask', true), before, null), '', 'asking again needs no warning');
});
