# DRAM Ethos

DRAM is the front end for any agent. You pick what runs underneath, and you make the front end your own.

Every change is judged against the five rules below. Each rule has a test. If a change fails one, redesign
it, or write down the shortcut and when it will be removed.

## 1. Modular

Every part can be added, replaced or removed on its own.

- Panels, commands, settings pages, themes and backends register themselves. DRAM's own parts use the same
  registration as a user's parts.
- One module does one job and talks to others through a small contract.

**Test:** can you remove this part without editing another one?

## 2. Agnostic

DRAM has no favourite agent, model or provider.

- A backend's name appears only in its own adapter.
- The interface asks what a backend can do, never which backend it is. A feature that a backend lacks is
  hidden or explained, not broken.
- Use the open standard when there is one: ACP for agents, MCP for tools, Agent Skills for skills,
  `AGENTS.md` for project rules.

**Test:** does this still work, or step aside cleanly, with a different backend?
`npm run check:agnostic` fails when the interface gains a new backend name.

## 3. Shared

One copy, used everywhere.

- Skills, memory, rules, tools and keys are set up once and offered to every backend that can use them.
- DRAM reads what you already have. It does not trap anything in a private format.
- Anything you customise is a plain file that you can copy, put in git or give to someone.

**Test:** does the user have to enter or maintain this twice?

## 4. Polished

Fewer things, finished.

- No dead controls. If it is on screen, it works.
- Every view handles loading, empty, error and disconnected states, and says what to do next.
- Keyboard use, readable contrast and reduced motion are part of done.

**Test:** would you be happy for this to be someone's first minute with DRAM?

## 5. Yours

Users can change DRAM without forking it.

- Themes, layout, shortcuts, commands and panels live in the user's folder and reload on save.
- Updates never overwrite them. One action resets them, and safe mode starts without them.
- User extensions say which powers they need, and the user approves them. Easy to change must not mean
  easy to attack.

**Test:** can a user change this without touching DRAM's source?

## Borrow the best, then combine it

DRAM takes the standout idea from each tool and makes it work with every backend. Take the idea, not the
code or the look, and credit it.

| Idea | Seen in | In DRAM |
| --- | --- | --- |
| One protocol for any agent | Zed, ACP | One adapter that runs any ACP agent |
| The app is built from the same parts a plugin gets | Hermes Desktop | One registry for panels, commands, pages and themes |
| Ask the agent to build the feature you want | Pi, OpenCode | "Add a panel that..." writes an extension into your folder |
| Jump back to any message and branch | Pi | A session tree you can see and click |
| Accept or reject each change, and follow the agent as it works | Zed | One review view for every backend |
| Comment on a diff line or a spot on a page | OpenCode, Codex | Point at it, in canvas or diff, and say what to change |
| Skills learned from finished work | Hermes | Suggested after a task, saved only if you approve |
| Separate workspaces for agents running side by side | Conductor | Each session can have its own worktree |
| Browse themes with a live preview | OpenCode | The same for layouts and panels |

Being neutral also allows things that a single agent's own app has little reason to build:

- **Hand over:** move a conversation from one agent to another part way through.
- **Compare:** send one prompt to two agents and keep the better answer.
- **One brain:** the same skills, memory and tools, whichever agent is active.
