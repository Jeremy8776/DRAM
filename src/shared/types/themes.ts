/** The look of DRAM: what a theme is, and what Settings shows about each one. */
export type ThemeScheme = 'dark' | 'light';

/** Each is one colour, written as #rrggbb. Lighter and see-through shades are made from them. */
export const THEME_COLORS = [
  'background', 'raised', 'hover', 'bubble', 'code', 'text', 'muted', 'faint', 'line', 'accent', 'success', 'warning', 'error', 'info'
] as const;
export type ThemeColor = (typeof THEME_COLORS)[number];

export interface Theme {
  name: string;
  author: string | null;
  scheme: ThemeScheme;
  colors: Record<ThemeColor, string>;
  /** Names of fonts on this computer. Null for DRAM's own. */
  fonts: { text: string | null; code: string | null };
  /** How large the text is and how round the corners are. 1 is DRAM's own. */
  sizes: { text: number; corners: number };
}

export interface ThemeSummary {
  id: string;
  name: string;
  author: string | null;
  /** True for a file of the user, false for one that comes with DRAM. */
  isOwn: boolean;
  scheme: ThemeScheme | null;
  /** What is wrong with the file. It can be neither tried nor used until that is put right. */
  mistake: string | null;
  /** Where the words or marks are hard to see. The theme works all the same. */
  remarks: string[];
  swatch: string[];
}

export interface ThemeOverview {
  folder: string;
  chosen: string;
  /** On screen for a try. Null when the chosen one is. */
  trying: string | null;
  /** Why the chosen theme is not on screen as its file says. */
  note: string | null;
  /** False in safe mode, which leaves the user's own files alone. */
  readsFolder: boolean;
  themes: ThemeSummary[];
  /** Changes with each change of the look. */
  version: string;
}
