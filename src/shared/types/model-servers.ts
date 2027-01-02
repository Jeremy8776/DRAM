/** The plain model servers that the user added, as Settings shows them. A key goes in once, and never comes out. */

export interface ModelServerSummary {
  /** The id of its engine. */
  id: string;
  name: string;
  address: string;
  model: string;
  hasKey: boolean;
  /** New chats use it. */
  isDefault: boolean;
}

export interface ModelServerList {
  servers: ModelServerSummary[];
  /** False when this computer cannot encrypt. DRAM then keeps no key. */
  canKeepKeys: boolean;
}

export interface ModelServerForm {
  /** The server to change, or null for a new one. */
  id: string | null;
  /** When it is empty, DRAM uses the address. */
  name: string;
  address: string;
  /** Empty when the user typed none. */
  key: string;
  /** Use the key that is saved for this server. A typed key wins. */
  keepsKey: boolean;
}

/** What DRAM found at the address. Nothing is saved yet. */
export interface ModelServerLook {
  name: string;
  address: string;
  models: string[];
  /** The model that it uses now, when the server still has it. */
  model: string | null;
  /** The key would cross a network that others may read. */
  isKeyExposed: boolean;
  /** The chats with this server go on at another address. */
  isMoved: boolean;
}
