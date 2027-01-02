/**
 * The user's skills for every agent: folders with a `SKILL.md`, as in the open standard (https://agentskills.io).
 * They are in `.dram/skills`, and in `.agents/skills`, which many tools share. A folder can be a link to skills that are
 * somewhere else, so nobody has to keep two copies.
 *
 * Invariants:
 * - DRAM only reads skills, and runs nothing in them. It writes one only when the user asks for an example, or presses a
 *   button below the whole text of one that an agent proposed. Both get a new name, so nothing is written over.
 * - An agent gets the list, not the skills. It reads a skill from its file, with the rights that the user gave the agent.
 * - Skills in a project are not listed. An agent reads those by itself, after DRAM's check of the folder.
 * - The folders are read each time that the list is needed, so a change counts for the next chat.
 */
import fs from 'fs/promises';
import path from 'path';
import { proposalOf, SKILL_SHAPE } from '../../shared/reply-proposals.js';
import type { SkillProposal } from '../../shared/reply-proposals.js';
import type { ProposalState, SkillEntry, SkillOverview } from '../../shared/types/brain.js';
import { KeyedQueue } from '../keyed-queue.js';
import { EXAMPLE, readSkill } from '../../shared/skill-format.js';

const FILE = 'SKILL.md';
const OFF_KEY = 'interface.skillsOff';
const SUGGEST_KEY = 'interface.skillSuggestions';
/** People sort skills in folders, and a link to a folder can lead back to itself. */
const MAX_DEPTH = 4;
const MAX_FOLDERS = 2000;
/** What a skill says about itself is at the top. */
const HEAD_BYTES = 16 * 1024;
/** Every chat pays for the list, so it ends somewhere. About 6,000 tokens. */
const MAX_LIST = 24 * 1024;
/** Short descriptions of all skills are better than long ones of some. */
const SHORTER = [Infinity, 200, 100];

const HOW_TO_SUGGEST = `When you have finished work in several steps that the user is likely to want again, and no skill in the list says how to do it, you can propose one. ${SKILL_SHAPE} The user reads it and decides if it is kept. Most replies have none.`;

export interface SkillPlace {
  /** Part of the id of each skill in it, so do not change it. */
  id: string;
  folder: string;
}

export interface SkillDeps {
  /** The first one is where DRAM makes an example. Of two skills with one name, the first is used. */
  places: [SkillPlace, ...SkillPlace[]];
  settings: { get(key: string): any; set(key: string, value: unknown): Promise<unknown> };
}

interface Found extends SkillEntry {
  file: string;
  /** The folder of its place, and the way from there. */
  root: string;
  inRoot: string;
}

async function readHead(file: string): Promise<string> {
  const handle = await fs.open(file, 'r');
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(HEAD_BYTES), 0, HEAD_BYTES, 0);
    return buffer.toString('utf8', 0, bytesRead);
  } finally {
    await handle.close();
  }
}

/** Every folder with a skill, by its path from `root`. A folder inside a skill belongs to that skill. */
async function findSkills(root: string): Promise<string[]> {
  const found: string[] = [];
  const seen = new Set<string>();
  const look = async (relative: string, depth: number): Promise<void> => {
    const folder = path.join(root, relative);
    const real = await fs.realpath(folder).catch(() => null);
    if (!real || seen.has(real) || seen.size >= MAX_FOLDERS) return;
    seen.add(real);
    const entries = await fs.readdir(folder, { withFileTypes: true }).catch(() => []);
    if (relative && entries.some(({ name }) => name === FILE)) {
      found.push(relative.split(path.sep).join('/'));
      return;
    }
    if (depth >= MAX_DEPTH) return;
    const names = entries.filter((entry) => !entry.isFile() && !/^\.|^node_modules$/.test(entry.name)).map(({ name }) => name).sort();
    // One after the other, so that the same folder wins each time when two lead to one place.
    for (const name of names) await look(path.join(relative, name), depth + 1);
  };
  await look('', 0);
  return found;
}

/** As many skills as fit, each with a description of at most `max` characters. The folder is there once, above its skills. */
function fill(skills: Found[], max: number): { lines: string[]; leftOut: number } {
  const lines: string[] = [];
  let size = 0;
  let count = 0;
  let above = '';
  for (const { name, description, root, inRoot } of skills) {
    const short = description.length > max ? `${description.slice(0, max).trimEnd()}...` : description;
    const more = [...(root === above ? [] : [`In ${root}:`]), `- ${name}: ${short} (${inRoot})`];
    size += more.join('\n').length + 1;
    if (size > MAX_LIST) break;
    above = root;
    lines.push(...more);
    count++;
  }
  return { lines, leftOut: skills.length - count };
}

export class Skills {
  private writes = new KeyedQueue();

  constructor(private deps: SkillDeps) { }

  async overview(): Promise<Omit<SkillOverview, 'others'>> {
    const skills = await this.find();
    return { folders: this.deps.places.map(({ folder }) => folder), skills: skills.map(({ id, name, description, state, why }) => ({ id, name, description, state, why })), leftOut: this.list(skills).leftOut, canSuggest: this.canSuggest };
  }

  /** On until the user turns it off. */
  get canSuggest(): boolean {
    return this.deps.settings.get(SUGGEST_KEY) !== false;
  }

  async letSuggest(isOn: boolean): Promise<void> {
    await this.deps.settings.set(SUGGEST_KEY, isOn);
  }

  /** What an agent is told, or an empty text when there is nothing to tell. */
  async tell(): Promise<{ text: string; remark: string | null }> {
    const { lines, leftOut } = this.list(await this.find());
    return {
      text: [lines.length && `The user has these skills for every agent. A skill says how to do one kind of work. When a task fits a description, read the file of that skill before you begin, and follow it. A file that a skill names is in the folder of that skill.\n\n${lines.join('\n')}`, this.canSuggest && HOW_TO_SUGGEST].filter(Boolean).join('\n\n'),
      remark: leftOut ? `Your list of skills is too long, so ${leftOut} of them ${leftOut === 1 ? 'is' : 'are'} left out. Turn off some that you do not need, in Settings under One brain.` : null
    };
  }

  turn(id: string, isOn: boolean): Promise<void> {
    return this.writes.run('off', async () => {
      await this.fileOf(id);
      const others = this.off().filter((each) => each !== id);
      await this.deps.settings.set(OFF_KEY, isOn ? others : [...others, id]);
    });
  }

  /** Only for a skill that is there, so the page cannot name any other file. */
  async fileOf(id: string): Promise<string> {
    const found = (await this.find()).find((each) => each.id === id);
    if (!found) throw new Error('This skill is not there any more.');
    return found.file;
  }

  async makeFolder(): Promise<string> {
    const [{ folder }] = this.deps.places;
    await fs.mkdir(folder, { recursive: true });
    return folder;
  }

  /** Writes an example under a name that is not in use yet, and gives its file. */
  async make(): Promise<string> {
    const root = await this.makeFolder();
    for (let number = 1; number < 100; number++) {
      const name = `my-skill${number === 1 ? '' : `-${number}`}`;
      try {
        await fs.mkdir(path.join(root, name));
      } catch (err) {
        if (err.code === 'EEXIST') continue;
        throw new Error(`DRAM could not make a folder in ${root} (${err.code}).`);
      }
      const file = path.join(root, name, FILE);
      await fs.writeFile(file, EXAMPLE.replace('name: my-skill', `name: ${name}`), { flag: 'wx' });
      return file;
    }
    throw new Error('There are too many skills with the name "my-skill".');
  }

  /** What the user has already of these proposals. */
  async compare(texts: unknown[]): Promise<ProposalState[]> {
    const skills = await this.find();
    return Promise.all(texts.map(async (text) => {
      const proposal = proposalOf(text);
      return proposal ? this.stateOf(proposal, skills) : 'taken';
    }));
  }

  /** Saves a proposal as a skill of the user's own, which is on. Never over one that is there. */
  addProposal(text: unknown): Promise<void> {
    return this.writes.run('add', async () => {
      const proposal = proposalOf(text);
      if (!proposal) throw new Error('This is not a skill that DRAM can save.');
      const state = await this.stateOf(proposal, await this.find());
      if (state === 'saved') return;
      const taken = new Error(`You have a skill with the name "${proposal.name}" already. DRAM does not write over it.`);
      if (state === 'taken') throw taken;
      const folder = path.join(await this.makeFolder(), proposal.name);
      try {
        await fs.mkdir(folder);
      } catch (err) {
        throw err.code === 'EEXIST' ? taken : new Error(`DRAM could not make the folder ${folder} (${err.code}).`);
      }
      try {
        await fs.writeFile(path.join(folder, FILE), proposal.text, { flag: 'wx' });
      } catch (err) {
        await fs.rm(folder, { recursive: true, force: true }).catch(() => { });
        throw new Error(`DRAM could not write the skill (${err.code}).`);
      }
      // An earlier skill with this name can have been turned off, and then deleted.
      await this.turn(`${this.deps.places[0].id}/${proposal.name}`, true);
    });
  }

  private async stateOf({ name, text }: SkillProposal, skills: Found[]): Promise<ProposalState> {
    const same = skills.filter((each) => each.name === name || path.posix.basename(path.posix.dirname(each.inRoot)) === name);
    for (const { file } of same) {
      const saved = await fs.readFile(file, 'utf8').catch(() => '');
      if (proposalOf(saved)?.text === text) return 'saved';
    }
    return same.length ? 'taken' : 'new';
  }

  private off(): string[] {
    const saved = this.deps.settings.get(OFF_KEY);
    return Array.isArray(saved) ? saved.filter((id) => typeof id === 'string') : [];
  }

  private async find(): Promise<Found[]> {
    const off = this.off();
    const names = new Set<string>();
    const all: Found[] = [];
    for (const { id: place, folder } of this.deps.places) {
      for (const relative of await findSkills(folder)) {
        const id = `${place}/${relative}`;
        const file = path.join(folder, relative, FILE);
        const where = { id, file, root: folder, inRoot: `${relative}/${FILE}` };
        const isOff = off.includes(id);
        try {
          const { name, description } = readSkill(path.posix.basename(relative), await readHead(file));
          const isTwice = !isOff && names.has(name);
          if (!isOff) names.add(name);
          all.push({ ...where, name, description, state: isOff ? 'off' : isTwice ? 'unusable' : 'on', why: isTwice ? 'There is another skill with this name, and that one is used.' : null });
        } catch (err) {
          all.push({ ...where, name: relative, description: '', state: isOff ? 'off' : 'unusable', why: err.code ? `DRAM cannot read its file (${err.code}).` : err.message });
        }
      }
    }
    return all;
  }

  private list(skills: Found[]): { lines: string[]; leftOut: number } {
    const on = skills.filter(({ state }) => state === 'on');
    let list = { lines: [] as string[], leftOut: on.length };
    for (const max of SHORTER) {
      list = fill(on, max);
      if (list.leftOut === 0) break;
    }
    return list;
  }
}
