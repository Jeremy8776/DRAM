/** DRAM IPC - What the user sets up once for every agent. Tool servers have `tools.ts`. The interface never names a file. */
import type { RulesOverview, SkillOverview } from '../../shared/types/brain.js';
import type { Rules } from '../brain/rules.js';
import type { Skills } from '../brain/skills.js';
import { validateString } from '../ipc-validation.js';

const MAX_ID = 1000;

export interface BrainDeps {
  rules: Rules;
  skills: Skills;
  /** The names of the engines that do not take this part from DRAM. */
  without(part: 'rules' | 'skills'): string[];
  /** Opens a file or folder in the user's own editor. Gives the problem as text, or an empty text. */
  open(file: string): Promise<string>;
}

export function registerBrainHandlers(ipc, { rules, skills, without, open }: BrainDeps) {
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
}
