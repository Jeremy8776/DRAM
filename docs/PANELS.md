# Panels

A panel is a small page of your own beside the chat. It is a folder with plain files, and you need no tools to make one.
Your agent can write one for you: give it this page and say what you want.

## Make your own

1. Open Settings, Panels, and press **Make one**. DRAM makes a small panel for notes and opens its folder.
2. Press **Show**, or press `Ctrl+K` and type its name.
3. Change a file and save. DRAM loads the panel again.

Drag its left edge to change the width. A panel that is open when DRAM closes is open again at the next start.

Your panels are in `.dram/panels` in your home folder. An update never changes them. To share one, give someone its folder.
Safe mode starts DRAM without them.

## The files

The name of the folder has small letters, digits and single hyphens, such as `my-weather`. In it are at least these two.

`panel.json` says what the panel is, and which powers it needs:

```json
{
  "name": "Weather",
  "about": "The temperature in London",
  "powers": ["network:api.open-meteo.com"]
}
```

`index.html` is the page:

```html
<!doctype html>
<html lang="en">
<link rel="stylesheet" href="dram/theme.css">
<h1>London</h1>
<p id="now" role="status">Looking...</p>
<script>
  const now = document.getElementById('now');
  const address = 'https://api.open-meteo.com/v1/forecast?latitude=51.5&longitude=-0.1&current=temperature_2m';
  panel.fetch(address).then(({ ok, status, text }) => {
    now.textContent = ok ? `${JSON.parse(text).current.temperature_2m} °C` : `The server said ${status}.`;
  }).catch((error) => { now.textContent = error.message; });
</script>
</html>
```

- More files can be beside them. Use short addresses, such as `style.css` or `js/main.js`.
- `dram/theme.css` is DRAM's own. It gives the panel the colours and fonts of your theme, and follows when you change it.
- A panel can have 300 files and 10 MB. Names that start with a dot are left out. Links to other places are refused.

## Powers

Without powers, a panel can show only its own content. It has no access to your files, keys, chats or the network. When it
needs more, it must say so in `panel.json`, and DRAM asks you before the panel runs.

| Power | What the panel can do | In the page |
| --- | --- | --- |
| `save` | Keep its own data, up to 1 MB | `await panel.save(value)`, `await panel.load()` (`null` at first) |
| `read-chat` | Read the title and the messages of the chat on screen | `await panel.readChat()`, `panel.onChat(callback)` |
| `write-message` | Add text to the message box. You still send it | `await panel.writeMessage(text)` |
| `network:` and a server | Use that one server, with `https` | `await panel.fetch(url, { method, headers, body })` |

- `panel.readChat()` gives `{ title, messages: [{ from, text }] }`. `from` is `you` or `agent`. `panel.onChat` calls back when
  another chat is on screen, or when an answer begins or ends.
- `panel.fetch()` gives `{ ok, status, type, text }`. Each server needs its own power. A server that sends the request on to
  one that you did not allow is refused.
- `await panel.powers()` gives the powers that the panel has now. You can also open it without them.
- What a panel saved is in `.dram/panel-data`, in a file with the name of its folder.
- There is no power for your keys or your files.

**Your yes is for the files as they are.** When one of them changes, DRAM asks again. Settings, Panels, **Take back** ends
it at once.

## Keys

Each panel has a command, so it can have a shortcut. Its name is `panel-` and the name of the folder, for example
`"panel-my-weather": "Ctrl+Alt+W"` in [shortcuts.json](SHORTCUTS-AND-LAYOUT.md). DRAM's shortcuts work inside a panel too.
`F6` leads out of a panel.

## When something is wrong

DRAM says what is wrong with the files, and the last good ones stay on screen. Put it right and save.

## How a panel is kept apart

Each panel is a page with a process and a session of its own. Everything to the outside is closed there: requests, calls,
name look-ups, other pages, new windows, downloads, and the microphone and camera. The main process checks the power for each
use (`src/main/panels/`). `test/panel-walls.test.js` tries the ways out in a real browser.

One limit: a panel that can read your chat and use a server can send your chat there. DRAM says so when it asks.
