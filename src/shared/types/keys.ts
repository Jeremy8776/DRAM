/** The user's keys as Settings shows them. No value is ever in here. */

/** An agent that the user gave a key to. */
export interface KeyHolder {
  engineId: string;
  name: string;
  /** The environment variable in which its program finds the key. */
  variable: string;
  /** It runs, and was started before this was so. */
  needsRestart: boolean;
}

export interface SavedKey {
  name: string;
  isSaved: boolean;
  /** The tool servers whose entry names it, also those that are off. */
  usedBy: string[];
  givenTo: KeyHolder[];
}

export interface KeyOverview {
  keys: SavedKey[];
  /** The agents that can get one. */
  agents: { id: string; name: string }[];
  /** The names of the engines that keep their own keys. */
  others: string[];
  /** False when this computer cannot encrypt. DRAM then keeps no key. */
  canKeep: boolean;
}
