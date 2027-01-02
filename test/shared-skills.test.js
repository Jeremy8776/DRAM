/** The user's skills for every agent: how a skill is read, where they are found, and who hears of them. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { createBrief } from '../runtime/main/brain/chat-brief.js';
import { EXAMPLE, readSkill } from '../runtime/shared/skill-format.js';
import { Skills } from '../runtime/main/brain/skills.js';
import { skillLines, skillsText } from '../runtime/renderer/components/settings/skills.js';
import { setup, textOf } from './helpers/acp-chat.mjs';

const skillText = (name, description = `Does ${name}.`) => `---\nname: ${name}\ndescription: ${description}\n---\nSteps of ${name}.\n`;
const describe = (...lines) => readSkill('door', ['---', 'name: door', ...lines, '---', 'Body'].join('\n')).description;

async function place(t, files = {}) {
    const home = await fs.mkdtemp(path.join(os.tmpdir(), 'dram-skills-'));
    t.after(() => fs.rm(home, { recursive: true, force: true }));
    const write = async (name, text) => {
        await fs.mkdir(path.dirname(path.join(home, name)), { recursive: true });
        await fs.writeFile(path.join(home, name), text);
    };
    for (const [name, text] of Object.entries(files)) await write(name, text);
    const saved = {};
    const skills = new Skills({
        places: [{ id: 'dram', folder: path.join(home, 'own') }, { id: 'agents', folder: path.join(home, 'common') }],
        settings: { get: (key) => saved[key], set: async (key, value) => { saved[key] = value; } }
    });
    const states = async () => Object.fromEntries((await skills.overview()).skills.map(({ id, state }) => [id, state]));
    return { home, write, skills, states };
}

test('a description is read in each way that people write one', () => {
    assert.equal(describe('description: Opens a door: slowly.'), 'Opens a door: slowly.');
    assert.equal(describe('description: "Says \\"open\\": now" # a note'), 'Says "open": now');
    assert.equal(describe("description: 'Jeremy''s door'"), "Jeremy's door");
    assert.equal(describe('description: Opens a door # a note'), 'Opens a door');
    assert.equal(describe('description: >-', '  Opens', '  a door.', 'license: MIT'), 'Opens a door.');
    assert.equal(describe('description: |', '  Opens', '', '  a door.'), 'Opens a door.');
    assert.equal(describe('description: Opens', '  a door.', 'metadata:', '  description: wrong'), 'Opens a door.');
    assert.equal(describe('metadata:', '  description: wrong', 'description: right'), 'right');
    assert.equal(describe('description: Opens\u200b a\u202e door'), 'Opens a door', 'without marks that the user cannot see');
    assert.equal(describe(`description: ${'x'.repeat(2000)}`).length, 1027);
});

test('the name of the folder is used when the name in the file is not a right one', () => {
    assert.equal(readSkill('door', skillText('open-door')).name, 'open-door');
    for (const name of ['Open Door', '-door', 'a--b', 'x'.repeat(65), '']) assert.equal(readSkill('door', skillText(name)).name, 'door', name);
    assert.equal(readSkill('door', `\uFEFF${skillText('open-door').replaceAll('\n', '\r\n')}`).name, 'open-door');
});

test('a file that says nothing about the skill is refused, with the reason', () => {
    assert.throws(() => readSkill('door', '# A door'), /between two lines of ---/);
    assert.throws(() => readSkill('door', '---\nname: door'), /between two lines of ---/);
    assert.throws(() => readSkill('door', '---\nname: door\n---\n'), /no "description"/);
});

test('skills are found in both folders, in folders of folders, and not inside another skill', async (t) => {
    const { skills, write, states } = await place(t, {
        'own/door/SKILL.md': skillText('door'),
        'own/door/parts/lock/SKILL.md': skillText('lock'),
        'own/house/window/SKILL.md': skillText('window'),
        'own/.hidden/x/SKILL.md': skillText('x'),
        'own/broken/SKILL.md': 'nothing',
        'own/readme.txt': 'not a skill',
        'common/door/SKILL.md': skillText('door'),
        'common/roof/SKILL.md': skillText('roof')
    });
    assert.deepEqual(await states(), {
        'dram/broken': 'unusable', 'dram/door': 'on', 'dram/house/window': 'on', 'agents/door': 'unusable', 'agents/roof': 'on'
    });
    await skills.letSuggest(false);
    const { text, remark } = await skills.tell();
    assert.equal(remark, null);
    assert.deepEqual(text.match(/^- [a-z]+/gm), ['- door', '- window', '- roof']);
    const [own, common] = skills.deps.places.map(({ folder }) => folder);
    assert.ok(text.endsWith(`In ${own}:\n- door: Does door. (door/SKILL.md)\n- window: Does window. (house/window/SKILL.md)\nIn ${common}:\n- roof: Does roof. (roof/SKILL.md)`), text);

    await skills.turn('dram/door', false);
    assert.equal((await states())['agents/door'], 'on', 'the other one with this name is used now');
    await skills.turn('dram/door', true);
    assert.equal((await states())['dram/door'], 'on');
    await write('own/new/SKILL.md', skillText('new'));
    assert.match((await skills.tell()).text, /^- new/m, 'a new one counts at once');
});

test('a link to skills somewhere else works, and one that leads back to itself ends', async (t) => {
    const { home, skills, states } = await place(t, { 'elsewhere/door/SKILL.md': skillText('door'), 'own/roof/SKILL.md': skillText('roof') });
    // A junction needs no special rights on Windows.
    await fs.symlink(path.join(home, 'elsewhere'), path.join(home, 'own', 'linked'), 'junction');
    await fs.symlink(path.join(home, 'own'), path.join(home, 'elsewhere', 'back'), 'junction');
    assert.deepEqual(await states(), { 'dram/linked/door': 'on', 'dram/roof': 'on' });
    assert.ok(await skills.fileOf('dram/linked/door'));
});

test('only a skill in the list can be opened or turned off', async (t) => {
    const { skills } = await place(t, { 'own/door/SKILL.md': skillText('door'), 'secret/SKILL.md': skillText('secret') });
    await assert.rejects(skills.fileOf('dram/../secret'), /not there any more/);
    await assert.rejects(skills.turn('dram/nothing', false), /not there any more/);
});

test('an example is made under a new name each time, and can be used at once', async (t) => {
    const { skills, states } = await place(t);
    await skills.letSuggest(false);
    assert.equal((await skills.tell()).text, '');
    await skills.make();
    const second = await skills.make();
    assert.match(await fs.readFile(second, 'utf8'), /^name: my-skill-2$/m);
    assert.deepEqual(await states(), { 'dram/my-skill': 'on', 'dram/my-skill-2': 'on' });
    assert.ok(readSkill('my-skill', EXAMPLE).description);
});

const many = (length) => Object.fromEntries(Array.from({ length }, (_, i) => [`own/s${i}/SKILL.md`, skillText(`s${i}`, 'x'.repeat(1000))]));

test('descriptions get shorter before a skill is left out', async (t) => {
    const { skills } = await place(t, many(60));
    const { text, remark } = await skills.tell();
    assert.equal(remark, null);
    assert.equal(text.match(/^- s\d+: x{200}\.\.\. \(/gm).length, 60);
});

test('a list that is still too long ends at a whole skill, and the user hears how many are left out', async (t) => {
    const { skills } = await place(t, many(250));
    const { text, remark } = await skills.tell();
    const told = text.match(/^- s\d+: x+\.\.\. \(.*\)$/gm).length;
    assert.ok(text.length < 26 * 1024 && told > 150, String(told));
    assert.match(remark, new RegExp(`so ${250 - told} of them are left out`));
    assert.equal((await skills.overview()).leftOut, 250 - told);
});

test('an agent hears of the skills with the rules, and a model that cannot read files does not', async (t) => {
    const { skills } = await place(t, { 'own/door/SKILL.md': skillText('door') });
    const brief = createBrief({ rules: { read: async () => ({ text: 'Be brief.', mistake: null }) }, skills, memory: { tell: async () => ({ text: '', remark: null }) } });
    const { chat } = setup(t, { brief });
    const { prompt } = JSON.parse(textOf(await chat('told')));
    assert.match(prompt[1], /Be brief\.\n\nThe user has these skills[\s\S]*- door: Does door\. \(door/);
    assert.doesNotMatch((await brief({ readsFiles: false })).text, /door/);
});

test('Settings says what each skill is for and why one cannot be used', () => {
    assert.deepEqual(skillLines({ description: 'Opens.', state: 'on', why: null }), ['Opens.']);
    assert.match(skillLines({ description: '', state: 'unusable', why: 'No file.' })[0], /Cannot be used: No file\./);
    const skill = { id: 'a', name: 'a', description: '', why: null };
    const text = skillsText({ folders: ['one', 'two'], skills: [{ ...skill, state: 'on' }, { ...skill, state: 'off' }], leftOut: 0, others: ['X'] });
    assert.deepEqual(text, ['DRAM also looks in two.', '1 of 2 skills are on. A change counts for new chats.', 'Not from DRAM: X.']);
    assert.deepEqual(skillsText({ folders: ['one'], skills: [], leftOut: 0, others: ['X'] }), ['You have no skills yet.']);
});
