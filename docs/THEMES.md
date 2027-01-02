# Themes

A theme is one plain file with colours, fonts and sizes. DRAM's own themes are such files too.

## Make your own

1. Open Settings, Interface, Look.
2. Press **Copy and change** at the theme that is nearest to what you want. DRAM makes a copy, uses it and opens the file.
3. Change a colour and save. DRAM shows it at once.

Your themes are in `.dram/themes` in your home folder. An update never changes them. To share one, give someone the file.
To add one from someone else, put the file in that folder.

## The file

```json
{
  "name": "Sea",
  "author": "Ann",
  "scheme": "dark",
  "colors": { "accent": "#00aaff", "background": "#04121a" },
  "fonts": { "text": "Georgia", "code": "Cascadia Code" },
  "sizes": { "text": 1.1, "corners": 0 }
}
```

Only `name` is needed. A colour that you leave out comes from DRAM's own theme of the same scheme (`dark` or `light`).
Write a colour as `#rrggbb`. A font is the name of one font on your computer.

| Colour | Where |
| --- | --- |
| `background` | The ground of everything |
| `raised` | Menus, dialogs and fields |
| `hover` | Under the mouse |
| `bubble` | The box around your own messages |
| `code` | Code inside a line |
| `text`, `muted`, `faint` | Words, from strong to weak |
| `line` | Borders and thin shades. Usually white on dark, and black on light |
| `accent` | Buttons, marks and the focus ring |
| `success`, `warning`, `error`, `info` | What went well, needs you, went wrong, or is worth knowing |

Both sizes are a number, and 1 is DRAM's own:

- `text` makes all text smaller or larger, from 0.85 to 1.25. To make everything larger, use `zoom` in the
  [layout](SHORTCUTS-AND-LAYOUT.md).
- `corners` makes corners rounder, up to 2, or square with 0. What is fully round, such as a switch, stays round.

DRAM makes all other shades from these, and chooses black or white for the words on an accent button.

## When something is wrong

- **A mistake in the file:** the last good look stays, and Settings says what is wrong.
- **Words that are hard to see:** DRAM measures the contrast. Below 3 it refuses the theme. Below 4.5 the theme works, and
  Settings tells you which colours to change.
- **You want DRAM's look back:** press **Reset** in the same place. Your files stay.
- **You cannot get that far:** start DRAM with `--safe-mode`. It then reads none of your files.
