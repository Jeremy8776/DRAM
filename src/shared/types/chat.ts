/** A chat that DRAM keeps: who it is with, where it works, and what was said. */
import type { MessagePart } from './message-parts.js';

export interface ChatRecord {
  /** Also the session key that engines see. */
  id: string;
  title: string;
  /** Null until the first message. Until then the chat uses the engine that is selected for new chats. */
  engineId: string | null;
  /** Null until an agent opens it. Until then the chat uses the workspace from Settings. */
  folder: string | null;
  /** True once the agent has answered. From then on its engine and folder stay as they are. */
  started: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface ChatMessage {
  /** `note` is DRAM's own remark. */
  role: 'user' | 'assistant' | 'note';
  content: string;
  /** An error that was shown in place of an answer. */
  failed?: boolean;
  /** What the agent did, in order. Left out when the reply is only text, and in chats saved before 01/2027. */
  parts?: MessagePart[];
}

/** What the interface needs to know about an engine, in place of its name. */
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
}

export interface ChatEngine extends EngineCapabilities {
  id: string;
  name: string;
}
