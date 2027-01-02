/** DRAM IPC - What the user sets up once for every agent. Tool servers have `tools.ts`. The interface never names a file. */
import type { MemoryOverview, RulesOverview, SkillOverview } from '../../shared/types/brain.js';
import type { Memory } from '../brain/memory.js';
import type { Rules } from '../brain/rules.js';
import type { Skills } from '../brain/skills.js';
import { validateString } from '../ipc-validation.js';

const MAX_ID = 1000;
/** A reply that proposes more than this is not one that a user reads line by line. */
const MAX_LINES = 100;

export interface BrainDeps {
  rules: Rules;
  skills: Skills;
  memory: Memory;
  /** The names of the engines that do not take this part from DRAM. */
  without(part: 'rules' | 'skills' | 'memory'): string[];
  /** Opens a file or folder in the user's own editor. Gives the problem as text, or an empty text. */
  open(file: string): Promise<string>;
}

export function registerBrainHandlers(ipc, { rules, skills, memory, without, open }: BrainDeps) {
  const show = async (place: string) => {
    const problem = await open(place);
    if (problem) throw new Error(problem);
  };

  ipc.handle('brain:rules', async (): Promise<RulesOverview> => {
    const { text, mistake } = await rules.read();
    return { file: rules.file, size: text.length, mistake, others: without('rules') };
  });
  ipc.handle('brain:openRules', async () => show(await rules.makeFile()));

  ipc.handle('brain:skills', async (): Promise<SkillOverview> => ({ ...await skills.overview(), others: without('skills') }));
  ipc.handle('brain:makeSkill', async () => show(await skills.make()));
  ipc.handle('brain:openSkills', async () => show(await skills.makeFolder()));
  ipc.handle('brain:openSkill', async (_event, id) => show(await skills.fileOf(validateString(id, MAX_ID))));
  ipc.handle('brain:turnSkill', async (_event, id, isOn) => skills.turn(validateString(id, MAX_ID), isOn === true));

  ipc.handle('brain:compareSkills', async (_event, texts) => {
    if (!Array.isArray(texts) || texts.length > MAX_LINES) throw new Error('These are not skills.');
    return skills.compare(texts);
  });
  ipc.handle('brain:addSkill', async (_event, text) => skills.addProposal(text));
  ipc.handle('brain:letSuggestSkills', async (_event, isOn) => skills.letSuggest(isOn === true));

  ipc.handle('brain:memory', async (): Promise<MemoryOverview> => {
    const { text, mistake } = await memory.read();
    return { file: memory.file, size: text.length, mistake, canSuggest: memory.canSuggest, others: without('memory') };
  });
  ipc.handle('brain:openMemory', async () => show(await memory.makeFile()));
  ipc.handle('brain:remember', async (_event, line) => memory.add(line));
  ipc.handle('brain:remembers', async (_event, lines) => {
    if (!Array.isArray(lines) || lines.length > MAX_LINES) throw new Error('These are not lines for the memory.');
    return memory.has(lines.map((line) => validateString(line, MAX_ID)));
  });
  ipc.handle('brain:letSuggest', async (_event, isOn) => memory.letSuggest(isOn === true));
}
