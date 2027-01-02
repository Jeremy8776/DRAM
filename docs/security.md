# Security

Security is a core requirement for DRAM.

## Controls

- Context isolation and sandboxed renderer execution
- Explicit IPC surface between renderer and main process
- Keys, passwords and tokens are encrypted on disk (`secure-storage.ts`). When the computer cannot encrypt, DRAM does not save them. Linux needs a keyring for this, such as GNOME Keyring or KWallet: without one the encryption has a password that everybody knows, so DRAM keeps no keys. A file that cannot be read is put aside and never written over
- The interface learns that a key is saved, and never gets the key (`src/shared/saved-keys.ts`). Only the main process uses it
- An agent gets one of the user's [keys](ONE-BRAIN.md#your-keys) only after a yes for that key, that agent and that variable. DRAM takes a given key out of everything that the agent says
- DRAM's page can talk only to DRAM and to the web server of an engine that says it has one (`engine-pages.ts`)
- Local-first defaults for data flow and runtime behavior
- A user's [panel](PANELS.md) runs in its own process and session, with no network and no access to DRAM. Each power it gets is approved by the user for its exact content, and checked in the main process
- A user's [command](COMMANDS.md) writes in the message box and runs commands that DRAM has. It cannot send a message or start a program
- A user's [rules and skills](ONE-BRAIN.md) are read from the user's own folders only, never from a project. DRAM runs nothing in a skill, and gives an agent no extra right to read or change one. A skill that an agent proposes is saved only by a button below its whole text, and never over another one
- An agent can only propose a line for the user's [memory](ONE-BRAIN.md). DRAM shows the whole line, refuses one with hidden characters, and writes it only after a press on its button
- A page in the canvas has no origin and no power of DRAM. When the user points at a place in it, the page only names that place, as words that the user sees before they are sent

## Operational Guardrails

- Avoid exposing external network surfaces by default
- Keep sensitive values out of renderer scope
- Prefer scoped handlers and audited IPC routes

## Validation

- Run security-related test suites:
  - `npm run test`
  - `npm run check:ipc`

## Related

- [Roadmap](../TODO.md) for security hardening backlog
- [Engines](BACKENDS.md)
