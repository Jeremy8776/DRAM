/** DRAM IPC - What the user sets up once for every agent. Tool servers have `tools.ts`. The interface never names a file. */
import type { RulesOverview } from '../../shared/types/brain.js';
import type { Rules } from '../brain/rules.js';

export interface BrainDeps {
  rules: Rules;
  /** The names of the engines that do not take the rules. */
  withoutRules(): string[];
  /** Opens a file in the user's own editor. Gives the problem as text, or an empty text. */
  open(file: string): Promise<string>;
}

export function registerBrainHandlers(ipc, { rules, withoutRules, open }: BrainDeps) {
  ipc.handle('brain:rules', async (): Promise<RulesOverview> => {
    const { text, mistake } = await rules.read();
    return { file: rules.file, size: text.length, mistake, others: withoutRules() };
  });
  ipc.handle('brain:openRules', async () => {
    const problem = await open(await rules.makeFile());
    if (problem) throw new Error(problem);
  });
}
