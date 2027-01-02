/** A chat that DRAM keeps: who it is with, where it works, and what was said. */
import type { ReplyChanges } from './changes.js';
import type { ChatOrigin } from './handover.js';
import type { MessagePart, Notice } from './message-parts.js';
import type { ChatWorktree } from './worktrees.js';

export interface ChatRecord {
  /** Also the session key that engines see. */
  id: string;
  title: string;
  /** Null until the first message. Until then the chat uses the engine that is selected for new chats. */
  engineId: string | null;
  /** Null until an agent opens it. Until then the chat uses the workspace from Settings. */
  folder: string | null;
  /** Set while the chat works in a separate copy of a project. `folder` is then inside that copy. */
  worktree?: ChatWorktree;
  /** True once the agent has answered. From then on its engine and folder stay as they are. */
  started: boolean;
  /** Set when the work came here from another chat. */
  from?: ChatOrigin;
  /** Set while it is compared with another chat, which got the same start. Gone when the other chat is deleted. */
  pair?: ChatPair;
  /** Something finished in it while the user looked at something else, and they have not looked since. */
  isUnseen?: true;
  createdAt: number;
  updatedAt: number;
}

/** Two chats that are shown side by side. Each one names the other. */
export interface ChatPair {
  /** The id of the other chat. */
  with: string;
  side: 'left' | 'right';
}

export interface StartedComparison {
  /** The two new chats, the left one first. */
  ids: [string, string];
  /** What did not come along, or null. */
  problem: string | null;
}

export interface ChatMessage {
  /** `note` is DRAM's own remark. `notice` is what the agent's program said beside the conversation. */
  role: 'user' | 'assistant' | 'note' | 'notice';
  content: string;
  /** An error that was shown in place of an answer. */
  failed?: boolean;
  /** What the agent did, in order. Left out when the reply is only text, and in chats saved before 01/2027. */
  parts?: MessagePart[];
  /** Only for a `notice`, whose `content` is the title. */
  notice?: SavedNotice;
  /** What its turn changed in the chat's folder. */
  changes?: ReplyChanges;
  /** DRAM made this message of the user: the failure of a check, or what a new agent is told at a hand-over. */
  byDram?: 'check' | 'brief';
  /** The user's own words in a message that DRAM made, at a branch. The rest of `content` is what the agent was told first. */
  asked?: string;
  /** How many images went with it. */
  images?: number;
  /** The names of the images that DRAM keeps. Fewer than `images` when one could not be saved. */
  imageFiles?: string[];
  /** What the turn of this reply used. Left out when nobody knows, as in chats saved before 01/2027. */
  usage?: ReplyUsage;
}

/** With how many times it came. */
export interface SavedNotice extends Notice {
  count: number;
}

/** Null is what the agent did not report. */
export interface ReplyUsage {
  inputTokens: number | null;
  outputTokens: number | null;
  /** In US dollars. */
  cost: number | null;
}

/** A saved chat that fits a search. */
export interface ChatMatch {
  id: string;
  /** The words around the place that was found. Null when only its title, agent or folder fits. */
  words: string | null;
  /** The words are from what the agent thought, planned or did, and nobody said them. */
  isWork?: true;
}

/** What the interface needs to know about an engine, in place of its name. */
/** The pages in Settings that are about the engine itself. `model` is the model in DRAM's own settings. */
export type EnginePage = 'model' | 'connections' | 'fallbacks' | 'skills' | 'integrations' | 'gateway' | 'cron' | 'memory' | 'health';

export interface EngineCapabilities {
  /** Each chat can work in its own folder. */
  usesFolder: boolean;
  /** Other apps can write in the same chats, so the engine's history is newer than DRAM's copy. */
  sharesChats: boolean;
  /** Works with the model and the thinking level from DRAM's own settings. */
  usesDramModel: boolean;
  /** Says what it uses in each chat: answers `chat.info`, and may send `session` events. */
  sendsInfo: boolean;
  /** Which tools it has: DRAM's one list of tool servers, its own that DRAM does not touch, or none. */
  tools: 'shared' | 'own' | 'none';
  /** Whose rules it follows besides those of a project: the user's one file in DRAM, its own, or none. */
  rules: 'shared' | 'own' | 'none';
  /** Whose skills it is told about besides those of a project. `none` is for one that cannot read files. */
  skills: 'shared' | 'own' | 'none';
  /** What it remembers from chat to chat: the user's one file in DRAM, a memory of its own, or nothing. */
  memory: 'shared' | 'own' | 'none';
  /** Can list the chats that it keeps itself, and open one in DRAM. Known only while it runs. */
  listsChats: boolean;
  /** Null when it does not say, or is not running. */
  readsImages: boolean | null;
  /** It can be held to reading: DRAM answers each of its requests to change a file, or it has no tools at all. */
  canReview: boolean;
  /** DRAM can give it the user's saved keys, each after a yes. */
  takesKeys: boolean;
  /** It answers these pages in Settings. The others are hidden while new chats use it. */
  pages: EnginePage[];
}

export interface ChatEngine extends EngineCapabilities {
  id: string;
  name: string;
}

/** What can happen in a chat that the user should know when they are not looking. */
export type ChatNews = 'blocked' | 'failed' | 'finished';

/** A chat that an agent keeps itself, and DRAM does not have. */
export interface AgentChat {
  /** The agent's own name for it. */
  id: string;
  /** Empty when the agent gave none. */
  title: string;
  updatedAt: number | null;
}

export interface AgentChatList {
  /** The newest first. */
  chats: AgentChat[];
  /** True when the agent has more than DRAM asked for. */
  hasMore: boolean;
}
