/** What the user sets up once for every agent, as Settings shows it. Tool servers have `tools.ts`. */

export interface RulesOverview {
  file: string;
  /** How many characters every new chat gets. Zero when there are no rules. */
  size: number;
  /** Why no chat gets them, or null. */
  mistake: string | null;
  /** The engines that do not take them from DRAM. */
  others: string[];
}
