/**
 * Turns a theme into the one style sheet that gives DRAM its colours and scales (`theme.css`). `variables.css` makes every other
 * shade from these, and no other sheet holds a colour of its own. Every size of a text and of a corner is a length times
 * the scale from here.
 *
 * Pure. It takes only a theme that `readTheme` made, whose values are checked.
 */
import type { Theme, ThemeColor, ThemeScheme } from '../../shared/types/themes.js';
import { wordsOn } from './theme-contrast.js';

const VARIABLES: Record<ThemeColor, string> = {
  background: '--bg-base',
  raised: '--bg-elevated',
  hover: '--bg-hover',
  bubble: '--bg-bubble',
  code: '--bg-code',
  text: '--text-primary',
  muted: '--text-secondary',
  faint: '--text-tertiary',
  line: '--line',
  accent: '--accent',
  success: '--color-success',
  warning: '--color-warning',
  error: '--color-error',
  info: '--color-info'
};

/** What follows from a dark or a light ground, and is no choice of a theme. */
const BY_SCHEME: Record<ThemeScheme, Record<string, string>> = {
  dark: { '--shadow': '#000000', '--backdrop': 'rgba(8, 6, 14, 0.62)', '--logo-filter': 'none' },
  // The logo is white with a purple dot. Turned around, it is black with a purple dot.
  light: { '--shadow': 'rgba(0, 0, 0, 0.25)', '--backdrop': 'rgba(20, 18, 28, 0.38)', '--logo-filter': 'invert(1) hue-rotate(180deg)' }
};

export function themeCss({ scheme, colors, fonts, sizes }: Theme): string {
  const values: Record<string, string> = {
    'color-scheme': scheme,
    ...Object.fromEntries(Object.entries(VARIABLES).map(([color, variable]) => [variable, colors[color]])),
    '--on-accent': wordsOn(colors.accent),
    '--on-warning': wordsOn(colors.warning),
    '--on-error': wordsOn(colors.error),
    ...BY_SCHEME[scheme],
    '--text-scale': String(sizes.text),
    '--corner-scale': String(sizes.corners),
    ...(fonts.text ? { '--theme-font': `'${fonts.text}'` } : {}),
    ...(fonts.code ? { '--theme-code-font': `'${fonts.code}'` } : {})
  };
  return `:root {\n${Object.entries(values).map(([name, value]) => `    ${name}: ${value};`).join('\n')}\n}\n`;
}
