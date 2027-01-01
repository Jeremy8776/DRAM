/** The user's one list of tool servers (MCP), as Settings shows it. No value from the file or of a secret is in it. */

/**
 * - `approved`: every agent gets it.
 * - `new` and `changed`: DRAM asks before the next chat gets it.
 * - `off`: the user turned it off in the file.
 * - `unusable`: `why` says what is wrong.
 */
export type ToolServerState = 'approved' | 'new' | 'changed' | 'off' | 'unusable';

export interface ToolServerSummary {
  name: string;
  state: ToolServerState;
  /** The program as written, or the web address without its path, because a path can hold a key. */
  place?: string;
  why?: string;
}

export interface ToolSecret {
  name: string;
  isSaved: boolean;
  /** The servers whose entry names it, also those that are off. */
  usedBy: string[];
}

export interface ToolOverview {
  file: string;
  /** What is wrong with the file as a whole. The servers are then the last good ones. */
  mistake: string | null;
  servers: ToolServerSummary[];
  secrets: ToolSecret[];
  /** False when this computer cannot encrypt. DRAM then keeps no secret. */
  canKeepSecrets: boolean;
}
