/** A chat that DRAM keeps: who it is with, where it works, and what was said. */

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
}

/** What the interface needs to know about an engine, in place of its name. */
export interface ChatEngine {
  id: string;
  name: string;
  /** Each chat can work in its own folder. */
  usesFolder: boolean;
  /** Other apps can write in the same chats, so the engine's history is newer than DRAM's copy. */
  sharesChats: boolean;
}
