/**
 * The user's one list of tool servers (MCP), as Settings shows it. No value from the file or of a secret is in the
 * list. The form for one server has what its entry says, without anything that looks like a key.
 */

/**
 * - `approved`: every agent gets it.
 * - `new` and `changed`: DRAM asks before the next chat gets it.
 * - `off`: the user turned it off.
 * - `unusable`: `why` says what is wrong.
 */
export type ToolServerState = 'approved' | 'new' | 'changed' | 'off' | 'unusable';

/** What can be done here. The rest is for the file itself. `turn` is on or off. */
export type ToolServerAction = 'test' | 'change' | 'turn' | 'remove';

export interface ToolServerSummary {
  name: string;
  state: ToolServerState;
  can: ToolServerAction[];
  /** The program as written, or the web address without its path, because a path can hold a key. */
  place?: string;
  why?: string;
}

/**
 * An environment variable of a program, or a header for a web address.
 * - `plain`: in the file as text. It may name a secret, as `${secret:NAME}`.
 * - `hidden`: in the file as text, but it looks like a key. `value` is empty, and saving keeps what is there.
 * - `secret`: only on the way to DRAM. It is kept encrypted, and the file gets a name for it.
 */
export interface ToolValue {
  name: string;
  value: string;
  kind: 'plain' | 'hidden' | 'secret';
}

export interface ToolServerForm {
  /** The name it has in the file now, or null for a new server. */
  was: string | null;
  /** Says which entry the form was made from, so that a later change in the file is not lost. */
  print: string;
  name: string;
  transport: 'local' | 'http' | 'sse';
  command: string;
  args: string[];
  url: string;
  values: ToolValue[];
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
