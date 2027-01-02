/** Panels that the user adds: what a panel is, and what DRAM shows about each one. */
export interface PanelPower {
  /** As it is written in `panel.json`, for example "save" or "network:api.example.com". */
  id: string;
  /** What it lets the panel do, in words for the user. */
  text: string;
}

export interface PanelSummary {
  /** The name of its folder. */
  id: string;
  name: string;
  about: string | null;
  /** Stands for its exact content. Null when no good content was seen since DRAM started. */
  version: string | null;
  powers: PanelPower[];
  /** What its powers can do together. */
  remark: string | null;
  /** True when it needs no powers, or the user allowed exactly this content. */
  isAllowed: boolean;
  /** True when the user allowed it as it was before its files changed. */
  wasAllowed: boolean;
  /** What is wrong with its files now. The last good content stays in use. */
  mistake: string | null;
}

export interface PanelOverview {
  folder: string;
  /** False in safe mode, which leaves the user's own files alone. */
  readsFolder: boolean;
  panels: PanelSummary[];
}

/** One panel on screen, from when it is opened until it is closed or loaded again. */
export interface OpenedPanel {
  run: string;
  url: string;
  partition: string;
}

export interface PanelChat {
  title: string;
  messages: { from: 'you' | 'agent'; text: string }[];
}

/** What only DRAM's page can do for a panel. Main asks it after it checked the power. */
export type PanelAsk = { kind: 'read-chat' } | { kind: 'write-message'; text: string; panel: string };

/** Keys that the user pressed in a panel, and that can be a shortcut of DRAM. */
export interface PanelKey {
  key: string;
  code: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
  repeat: boolean;
}
