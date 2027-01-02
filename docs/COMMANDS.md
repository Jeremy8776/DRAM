# Your own commands

A command of your own puts a text in the message box, or runs commands that DRAM has, one after the other. Each is one
plain file. Your agent can write one for you: give it this page and say what you want.

## Make your own

1. Open Settings, Shortcuts, and press **Make one** at Your commands. DRAM writes a small example and opens it.
2. Change it and save. DRAM follows at once.
3. Press `Ctrl+K` and type its name.

Your commands are in `.dram/commands` in your home folder. An update never changes them. To share one, give someone the file.

## The file

The name has small letters, digits and single hyphens, and ends in `.md`, such as `explain-simply.md`. All of it can be the
text that goes in the message box:

```text
Explain this to me in simple words, with one example:
```

To say more about it, start with lines between two `---`:

```text
---
title: Explain it simply
words: easy beginner
run: new-chat
---
Explain this to me in simple words, with one example:
```

| Line | What it does |
| --- | --- |
| `title` | The name in the list. Without it, the name of the file is used |
| `words` | More words to find it by |
| `run` | Commands of DRAM, with commas between them. They run first, in this order, and then the text is written |

Each line can be left out, and so can the text when there is a `run`. The names for `run` are in
[Shortcuts and layout](SHORTCUTS-AND-LAYOUT.md). When one of them cannot be used, the command stops there and says so.

**A command never sends.** The text goes below what you have in the message box already, and you send it. A command cannot
start a program, and it cannot run another command of yours. So a file that you got from someone else can do nothing
before you have read its text in the message box.

## Keys

The name for a shortcut is `command-` and the name of the file, for example `"command-explain-simply": "Ctrl+Alt+E"` in
[shortcuts.json](SHORTCUTS-AND-LAYOUT.md). You can set it in Settings, Shortcuts too.

## When something is wrong

A file with a mistake changes nothing. The last good command stays until DRAM closes, and Settings says what is wrong.
Safe mode starts DRAM without your commands.
