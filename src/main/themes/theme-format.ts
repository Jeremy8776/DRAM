/**
 * Reads one theme file. DRAM's own themes and the user's go through here in the same way.
 *
 * Pure. A theme can come from anyone, so this is a trust boundary. Invariants:
 * - Only the fields below are accepted, each with a checked value. Nothing in a file reaches the page as CSS text.
 * - A field that is not known is a mistake, so that a wrong name does not go unnoticed.
 */
import { THEME_COLORS } from '../../shared/types/themes.js';
import type { Theme, ThemeColor, ThemeScheme } from '../../shared/types/themes.js';

/** What a theme leaves out comes from DRAM's own theme of the same scheme. */
export type ThemeBases = Partial<Record<ThemeScheme, Theme>>;

const FIELDS = ['$schema', 'name', 'author', 'scheme', 'colors', 'fonts', 'sizes'];
const FONTS = ['text', 'code'];
/** Text that is larger than this does not fit in the buttons. The size of everything is in the layout. */
const SIZES: Record<string, { min: number; max: number }> = { text: { min: 0.85, max: 1.25 }, corners: { min: 0, max: 2 } };
const COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const LINE = /^[^\p{C}\p{Zl}\p{Zp}]{1,60}$/u;
const FONT = /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,59}$/u;

type Fields = Record<string, unknown>;

function readObject(value: unknown, what: string, known: readonly string[]): Fields {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(`${what} must be a list of names and values in { }.`);
  const wrong = Object.keys(value).find((name) => !known.includes(name));
  if (wrong !== undefined) throw new Error(`${what} has "${wrong.slice(0, 40)}", which DRAM does not know. It knows ${known.filter((name) => name !== '$schema').join(', ')}.`);
  return value as Fields;
}

function readLine(value: unknown, field: string): string {
  if (typeof value !== 'string' || !LINE.test(value.trim())) throw new Error(`"${field}" must be one line of text with 60 characters at most.`);
  return value.trim();
}

function readColor(value: unknown, name: string): string {
  if (typeof value !== 'string' || !COLOR.test(value)) throw new Error(`The colour "${name}" must be written as "#rrggbb", for example "#7c3aed".`);
  const color = value.toLowerCase();
  return color.length === 7 ? color : `#${[...color.slice(1)].map((digit) => digit + digit).join('')}`;
}

function readFont(value: unknown, name: string): string {
  if (typeof value !== 'string' || !FONT.test(value)) throw new Error(`The font "${name}" must be the name of one font on this computer, for example "Georgia".`);
  return value;
}

function readSize(value: unknown, name: string): number {
  const { min, max } = SIZES[name];
  if (typeof value !== 'number' || !(value >= min && value <= max)) throw new Error(`The size "${name}" must be a number from ${min} to ${max}, and 1 is normal.`);
  return value;
}

/** Throws with what is wrong, in words for the user. */
export function readTheme(text: string, bases: ThemeBases): Theme {
  let json: unknown;
  try {
    json = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch (err) {
    throw new Error(`This is not correct JSON: ${err.message}`);
  }
  const file = readObject(json, 'The file', FIELDS);
  const name = readLine(file.name, 'name');
  const author = file.author === undefined ? null : readLine(file.author, 'author');
  const scheme = file.scheme ?? 'dark';
  if (scheme !== 'dark' && scheme !== 'light') throw new Error('"scheme" must be "dark" or "light".');

  const base = bases[scheme];
  const colors = { ...base?.colors } as Record<ThemeColor, string>;
  for (const [color, value] of Object.entries(readObject(file.colors ?? {}, '"colors"', THEME_COLORS))) colors[color] = readColor(value, color);
  const missing = THEME_COLORS.find((color) => colors[color] === undefined);
  if (missing) throw new Error(`The colour "${missing}" is missing.`);

  const fonts = { text: base?.fonts.text ?? null, code: base?.fonts.code ?? null };
  for (const [font, value] of Object.entries(readObject(file.fonts ?? {}, '"fonts"', FONTS))) fonts[font] = readFont(value, font);

  const sizes = { text: base?.sizes.text ?? 1, corners: base?.sizes.corners ?? 1 };
  for (const [size, value] of Object.entries(readObject(file.sizes ?? {}, '"sizes"', Object.keys(SIZES)))) sizes[size] = readSize(value, size);
  return { name, author, scheme, colors, fonts, sizes };
}

/** The file for a theme, with every colour and size in it, so that the user sees what can be changed. */
export function writeTheme({ name, author, scheme, colors, fonts, sizes }: Theme): string {
  const named = Object.fromEntries(Object.entries(fonts).filter(([, font]) => font !== null));
  return `${JSON.stringify({ name, ...(author ? { author } : {}), scheme, colors, ...(Object.keys(named).length ? { fonts: named } : {}), sizes }, null, 2)}\n`;
}
