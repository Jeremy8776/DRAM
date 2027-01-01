/** What an agent says about itself in one chat. The interface shows this in place of DRAM's own settings. */

export interface SessionChoice {
  value: string;
  name: string;
  description: string;
  /** The heading above this choice, or empty. */
  group: string;
}

/** Something that the agent lets the user set. */
export interface SessionOption {
  id: string;
  name: string;
  description: string;
  /** A hint for where to show it, such as `mode` or `model`. Agents may send any word, or none. */
  category: string | null;
  /** True or false for an on/off option. */
  value: string | boolean;
  /** Empty for an on/off option. */
  choices: SessionChoice[];
}

export interface SessionCommand {
  name: string;
  description: string;
  /** What to type after the name, or empty. */
  hint: string;
}

export interface SessionInfo {
  title: string | null;
  /** Null when the agent does not say which model it uses. */
  model: { id: string; name: string } | null;
  /** The name of the current mode. */
  mode: string | null;
  /** In the agent's own order, the most important first. */
  options: SessionOption[];
  commands: SessionCommand[];
  /** Tokens in the model's context now, and how many fit. */
  context: { used: number; size: number } | null;
  /** Everything the chat used so far, as the agent counts it. Null when it does not say. */
  totalTokens: number | null;
  /** Whether the agent can read images. Null when it does not say. */
  images: boolean | null;
  /** False while the agent has not opened the chat. Then this is what it said last time, with the user's own picks. */
  isOpen: boolean;
}

/** The payload of a `session` event, and the answer to `chat.info`. `info` is null while nothing is known. */
export interface SessionInfoMessage {
  sessionKey: string;
  engineId: string;
  info: SessionInfo | null;
}
