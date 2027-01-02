# Shortcuts and layout

Both are plain files in `.dram` in your home folder. There is no file until you change something, and an update never
changes them. You can set everything in Settings too. DRAM follows each time a file is saved.

## All commands

Press `Ctrl+K` for the list of everything you can do now. Type a few letters, then press Enter.

## shortcuts.json

```json
{
  "new-chat": "Ctrl+T",
  "compare": "Ctrl+Shift+C",
  "show-usage": null
}
```

The name is that of the command, and `null` means no keys. `Ctrl` means `Cmd` on a Mac. Keys need `Ctrl` or `Alt`, or are
one of `F1` to `F24`. Keys for editing text, such as `Ctrl+C`, cannot be used. When you give a command the keys of another
one, the other one has none.

| Group | Names |
| --- | --- |
| Chat | `new-chat`, `close-chat`, `next-chat`, `previous-chat`, `saved-chats`, `write-message`, `stop-answer`, `remember`, `make-skill`, `attach-file`, `show-changes`, `show-tree`, `canvas-comment`, `set-check`, `compare`, `hand-over`, `bring-back` |
| Go to | `show-chat`, `show-usage`, `show-memory`, `show-settings`, `show-agents`, `chat-list`, `canvas`, `voice` |
| Look | `larger`, `smaller`, `normal-size`, `reset-theme` |
| DRAM | `commands`, `safe-mode`, `leave-safe-mode` |
| Panels | `panel-` and the name of the folder of [your panel](PANELS.md) |
| Yours | `command-` and the name of the file of [your command](COMMANDS.md) |

## layout.json

```json
{
  "zoom": 1.1,
  "chatWidth": 1100,
  "chatListWidth": 280,
  "panelWidth": 520,
  "canvasWidth": 800,
  "hide": ["voice", "canvas"]
}
```

- `zoom` is the size of everything, from 0.7 to 2.
- `chatWidth` is the longest line of a message, from 500 to 2400 pixels.
- `chatList` is `false` when the list of chats is folded away. `Ctrl+B` changes it. A narrow window always starts without it.
- `chatListWidth` is the width of that list, from 180 to 480 pixels.
- `panelWidth` is the width of Changes and of [your panels](PANELS.md), from 320 to 1600 pixels. Without it, each has its own.
- `canvasWidth` is the width of Canvas, from 420 to 2400 pixels. Without it, Canvas takes about half of the room.
- `hide` takes buttons away: `usage`, `memory`, `chat-list`, `saved-chats`, `attach`, `voice`, `canvas`. Each is still in the
  list of commands.

You can also drag the edge of the list, Canvas or the panel, or use the arrow keys on it. A double click gives DRAM's own width again.
In a small window you see less of these widths.

## When something is wrong

A file with a mistake changes nothing. The last good one stays in use, and Settings says what is wrong. **Reset** in
Settings puts your file aside under a name with `.old`. **Safe mode** starts DRAM without your themes, shortcuts, layout,
commands and panels: use the command "Restart in safe mode", or start DRAM with `--safe-mode`.
