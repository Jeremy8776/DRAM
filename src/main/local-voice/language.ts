/** Which language the local voices should read a text in. */

const KNOWN = new Set('en ko ja ar bg cs da de el es et fi fr hi hr hu id it lt lv nl pl pt ro ru sk sl sv tr uk vi'.split(' '));

/** Letters that give a language away. Cyrillic is Russian unless the user's own language uses it too. */
const SCRIPTS: [RegExp, string[]][] = [
    [/[\p{Script=Hiragana}\p{Script=Katakana}]/u, ['ja']],
    [/\p{Script=Hangul}/u, ['ko']],
    [/\p{Script=Arabic}/u, ['ar']],
    [/\p{Script=Devanagari}/u, ['hi']],
    [/\p{Script=Greek}{3}/u, ['el']],
    [/\p{Script=Cyrillic}{2}/u, ['ru', 'uk', 'bg']]
];

/**
 * Null when the voices cannot read it.
 *
 * shortcut: a text in Latin letters is read in the user's own language, so an English reply to a French user gets a
 * French accent. Detect the language when someone uses DRAM in two of them.
 */
export function languageOf(text: string, preferred: string): string | null {
    const own = preferred.toLowerCase().split(/[-_]/)[0];
    for (const [letters, languages] of SCRIPTS) {
        if (letters.test(text)) return languages.includes(own) ? own : languages[0];
    }
    if (/\p{Script=Latin}/u.test(text)) return KNOWN.has(own) && !SCRIPTS.some(([, languages]) => languages.includes(own)) ? own : 'en';
    // Chinese, Thai, Hebrew and others. Numbers alone are fine in any language.
    if (/\p{L}/u.test(text)) return null;
    return KNOWN.has(own) ? own : 'en';
}
