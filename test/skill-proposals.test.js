/** Skills that an agent proposes: how one is read out of a reply, and that only a press saves it, under a new name. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { Skills } from '../runtime/main/brain/skills.js';
import { registerBrainHandlers } from '../runtime/main/ipc/brain.js';
import { takeSentences, processTtsStreaming } from '../runtime/renderer/modules/tts-handler.js';
import { MAX_SKILL, proposalOf, splitProposals } from '../runtime/shared/reply-proposals.js';

const skill = (name = 'write-notes', body = '1. Look at the changes.') => `---\nname: ${name}\ndescription: Writes ${name}.\n---\n${body}\n`;
const block = (text, marks = '````') => `${marks}skill\n${text}${marks}`;

test('a skill is taken out of a reply as a whole, with its own code blocks', () => {
    const text = skill('write-notes', 'Run this:\n\n```powershell\ngit log\n```\n\nThen write.');
    for (const reply of [`Done.\n\n${block(text)}`, `Done.\r\n\r\n${block(text).replaceAll('\n', '\r\n')}`, `Done.\n\n${block(text, '```')}`]) {
        assert.deepEqual(splitProposals(reply), { text: 'Done.', lines: [], skills: [{ name: 'write-notes', description: 'Writes write-notes.', text }] }, reply);
    }
    const both = splitProposals(`Done.\n${block(text)}\n[memory] You like tea.\n${block(text)}`);
    assert.deepEqual([both.text, both.lines, both.skills.length], ['Done.', ['You like tea.'], 1]);
});

test('a block that cannot be saved as it is stays in the text', () => {
    for (const reply of [
        'Done.', '```skill\nno lines about it\n```', `\`\`\`\`skill\n${skill()}`, `\`\`\`\`markdown\n${block(skill(), '```')}\n\`\`\`\``,
        block(skill('Write Notes')), block(skill('../up')), block(skill('con')), block(skill('a', 'Say\u202e this.')), block(skill('a', 'x'.repeat(MAX_SKILL))),
        block('---\nname: a\n---\nSteps\n')
    ]) assert.deepEqual(splitProposals(reply), { text: reply, lines: [], skills: [] }, reply.slice(0, 80));
    assert.equal(proposalOf(5), null);
});

test('a proposal is not read aloud, also while it still comes in', async () => {
    assert.deepEqual(takeSentences(`Done.\n${block(skill())}\nBye. `), { sentences: ['Done.', 'Bye.'], rest: '' });
    assert.deepEqual(takeSentences('```js\nlet a;\n```\n').sentences, ['```js', 'let a;', '```'], 'other code is as it was');
    const said = [];
    for (const piece of ['Done.\n````sk', 'ill\n---\nname: a. b', '\nMore. Words.\n', '````']) await processTtsStreaming(piece, false, 'r', (text) => said.push(text));
    await processTtsStreaming(null, true, 'r', (text) => said.push(text));
    await processTtsStreaming('Yes.\n````skill\nIt was cut. Off', true, 's', (text) => said.push(text));
    assert.deepEqual(said, ['Done.', 'Yes.']);
});

async function place(t) {
    const home = await fs.mkdtemp(path.join(os.tmpdir(), 'dram-proposals-'));
    t.after(() => fs.rm(home, { recursive: true, force: true }));
    const saved = {};
    const skills = new Skills({
        places: [{ id: 'dram', folder: path.join(home, 'own') }, { id: 'agents', folder: path.join(home, 'common') }],
        settings: { get: (key) => saved[key], set: async (key, value) => { saved[key] = value; } }
    });
    return { home, skills, file: (name) => path.join(home, 'own', name, 'SKILL.md') };
}

test('a saved proposal is a skill like any other, and nothing is written over', async (t) => {
    const { home, skills, file } = await place(t);
    assert.deepEqual(await skills.compare([skill(), 'nothing']), ['new', 'taken']);
    await skills.addProposal(skill().replaceAll('\n', '\r\n'));
    await skills.addProposal(skill());
    assert.equal(await fs.readFile(file('write-notes'), 'utf8'), skill());
    assert.match((await skills.tell()).text, /- write-notes: Writes write-notes\./);

    const other = skill('write-notes', 'Something else.');
    assert.deepEqual(await skills.compare([skill(), other]), ['saved', 'taken']);
    await assert.rejects(skills.addProposal(other), /already\. DRAM does not write over it/);
    assert.equal(await fs.readFile(file('write-notes'), 'utf8'), skill());

    await fs.mkdir(path.join(home, 'common', 'paint'), { recursive: true });
    await fs.writeFile(path.join(home, 'common', 'paint', 'SKILL.md'), skill('paint'));
    await assert.rejects(skills.addProposal(skill('paint', 'Mine.')), /already/, 'a name in the other folder counts too');
    await fs.mkdir(path.join(home, 'own', 'empty'));
    await assert.rejects(skills.addProposal(skill('empty')), /already/, 'and so does a folder with no skill in it');
    await assert.rejects(skills.addProposal(skill('../up')), /not a skill/);
    await assert.rejects(skills.addProposal(undefined), /not a skill/);
});

test('two presses at the same time save it once, and a name that was turned off before is on again', async (t) => {
    const { home, skills } = await place(t);
    await Promise.all([skills.addProposal(skill()), skills.addProposal(skill())]);
    await skills.turn('dram/write-notes', false);
    await fs.rm(path.join(home, 'own', 'write-notes'), { recursive: true });
    await skills.addProposal(skill());
    assert.deepEqual((await skills.overview()).skills.map(({ state }) => state), ['on']);
});

test('agents hear how to propose a skill until the user turns that off', async (t) => {
    const { skills } = await place(t);
    assert.match((await skills.tell()).text, /^When you have finished work[\s\S]*````skill/);
    await skills.letSuggest(false);
    assert.equal((await skills.tell()).text, '');
    await skills.addProposal(skill());
    assert.doesNotMatch((await skills.tell()).text, /propose/);
});

test('the interface can compare, save and turn proposals off, and a wrong list is refused', async (t) => {
    const { skills } = await place(t);
    const handlers = {};
    registerBrainHandlers({ handle: (name, run) => { handlers[name] = (...args) => run({}, ...args); } }, { rules: {}, skills, memory: {}, without: () => [], open: async () => '' });
    assert.deepEqual(await handlers['brain:compareSkills']([skill(), 7]), ['new', 'taken']);
    await assert.rejects(async () => handlers['brain:compareSkills'](skill()));
    await handlers['brain:addSkill'](skill());
    await handlers['brain:letSuggestSkills'](false);
    const { canSuggest, skills: list } = await handlers['brain:skills']();
    assert.deepEqual([canSuggest, list.length], [false, 1]);
});
