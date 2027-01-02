/**
 * Can people read it? The contrast of a theme's colours, as WCAG 2 counts it: 1 is the same colour, 21 is black on white.
 *
 * Pure. A theme below `need` is refused, because the user could not read the way back. Below `want` it is only remarked on.
 */
import type { Theme, ThemeColor } from '../../shared/types/themes.js';

const WORDS = { need: 3, want: 4.5 };
const MARKS = { need: 1.5, want: 3 };

const PAIRS: { what: string; color: ThemeColor; on: ThemeColor[]; limits: typeof WORDS }[] = [
  { what: 'text', color: 'text', on: ['background', 'raised', 'hover', 'bubble', 'code'], limits: WORDS },
  { what: 'muted', color: 'muted', on: ['background', 'raised'], limits: WORDS },
  { what: 'success', color: 'success', on: ['background'], limits: WORDS },
  { what: 'warning', color: 'warning', on: ['background'], limits: WORDS },
  { what: 'error', color: 'error', on: ['background'], limits: WORDS },
  { what: 'info', color: 'info', on: ['background'], limits: WORDS },
  { what: 'faint', color: 'faint', on: ['background'], limits: MARKS },
  { what: 'accent', color: 'accent', on: ['background'], limits: MARKS }
];

function lightness(color: string): number {
  const [red, green, blue] = [1, 3, 5].map((at) => {
    const part = parseInt(color.slice(at, at + 2), 16) / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

export function contrast(one: string, other: string): number {
  const [high, low] = [lightness(one), lightness(other)].sort((a, b) => b - a);
  return (high + 0.05) / (low + 0.05);
}

/** White words where they can be read, and otherwise the better of white and black. */
export function wordsOn(color: string): string {
  const white = contrast('#ffffff', color);
  return white >= WORDS.want || white >= contrast('#000000', color) ? '#ffffff' : '#000000';
}

/** Rounded down, so that a colour just below a limit never looks as if it reached it. */
const show = (ratio: number) => String(Math.floor(ratio * 10) / 10);

export function checkContrast(colors: Theme['colors']): { mistake: string | null; remarks: string[] } {
  const remarks: string[] = [];
  for (const { what, color, on, limits } of PAIRS) {
    for (const ground of on) {
      const ratio = contrast(colors[color], colors[ground]);
      const found = `"${what}" on "${ground}" has a contrast of ${show(ratio)}`;
      if (ratio < limits.need) return { mistake: `${found}, which is too low to see. Make it ${limits.need} or more, and ${limits.want} to be easy to read.`, remarks: [] };
      if (ratio < limits.want) remarks.push(`${found}. From ${limits.want} it is easy to ${limits === WORDS ? 'read' : 'see'}.`);
    }
  }
  return { mistake: null, remarks };
}
