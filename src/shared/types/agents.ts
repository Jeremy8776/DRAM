/** What the Agents window shows: the agents DRAM has, the public ones it can add, and what a test found out. */

/** One way to sign in, in the agent's own words. */
export interface SignInWay {
  name: string;
  description: string;
  /** What DRAM sends to start it. Missing when the agent wants something else, such as a key or its own terminal. */
  id?: string;
}

/** What an agent said about itself when DRAM started it. No prompt is needed for this. */
export interface AgentReport {
  /** ISO date. */
  testedAt: string;
  /** The agent's own name and version, or empty. */
  name: string;
  version: string;
  images: boolean;
  /** Whether a chat can go on after a restart: with all that was said, without showing it again, or not at all. */
  reopens: 'whole' | 'silent' | 'no';
  /** Takes tool servers that are on the web, and not only programs on this computer. */
  webTools: boolean;
  /** Null when the agent does not say. */
  needsSignIn: boolean | null;
  signIn: SignInWay[];
}

/** Exactly what DRAM starts. */
export interface AgentLaunch {
  /** Full path. */
  program: string;
  args: string[];
  env: Record<string, string>;
}

/** How DRAM can get an agent that is not on this computer. */
export type AgentSourceInfo =
  /** DRAM downloads it and compares it with the published checksum. */
  | { kind: 'download'; from: string; sha256: string; folder: string }
  /** npm gets it, and compares every package with npm's own checksum. */
  | { kind: 'npm'; package: string; folder: string }
  /** DRAM does not get it. `why` says why, and `how` is an address or a command for the user. */
  | { kind: 'self'; why: string; how: string; args: string[] };

/** An agent from the public list. */
export interface PublicAgent {
  id: string;
  name: string;
  version: string;
  description: string;
  authors: string[];
  license: string;
  licenseUrl: string | null;
  website: string | null;
  repository: string | null;
  /** Null when it is not on this computer. */
  launch: AgentLaunch | null;
  /** False when only the program's name fits, so that it can be another product. */
  isCertain: boolean;
  /** Null when there is nothing for this computer. */
  source: AgentSourceInfo | null;
  /** The version that the user added. Null when it was not added, and empty when DRAM does not know the version. */
  addedVersion: string | null;
}

/** An agent or other engine that DRAM can chat with. */
export interface KnownAgent {
  id: string;
  name: string;
  isAvailable: boolean;
  /** New chats use it. */
  isDefault: boolean;
  /** Only for an agent that the user added. */
  added: { launch: AgentLaunch; version: string | null; report: AgentReport } | null;
  /** What the public list has in place of the version that DRAM got for the user. */
  newer: { offerId: string; version: string } | null;
}

export interface AgentsView {
  known: KnownAgent[];
  offers: PublicAgent[];
  /** How many entries of the public list DRAM could not use. */
  skipped: number;
  /** `saved` is an older list, and `none` means that there is no list. */
  source: 'live' | 'saved' | 'none';
  updatedAt: string | null;
  error: string | null;
}

/** What to test: an agent from the public list, or the user's own command. */
export type AgentTarget = { offerId: string } | { name: string; command: string; args: string[] };

export interface InstallProgress {
  offerId: string;
  /** In bytes. `total` is null when the server does not say. */
  received: number;
  total: number | null;
}
