# Architecture

DRAM is an Electron app. It is the front end, and each chat is answered by an engine that DRAM does not own: an agent, a
gateway or a model server.

## Parts

- `src/main`: the main process. It starts engines, keeps chats, settings and keys, and answers the interface.
  - `engine/backends`: one adapter per kind of engine, and the registry that knows them. See [Engines](BACKENDS.md).
  - `ipc`: what the interface may ask for.
  - `brain`: the rules, skills, memory, tool servers and keys that engines share. See [One brain](ONE-BRAIN.md).
- `src/preload`: the one list of calls that the interface can make.
- `src/renderer`: the interface. It has no access to files, programs or keys.
- `src/shared`: types and small functions for both sides.
- `packages/dram-plugin`: a plugin package for OpenClaw.

## What happens to a message

1. The interface sends the message with the id of its chat.
2. The main process finds the engine of that chat in the registry, and starts it if needed.
3. The adapter turns the message into what the engine understands, and its answer into DRAM's chat events.
4. The interface draws the events. It does not know which engine sent them.

An engine says in `getCapabilities()` what it can do. The interface shows only that.

## Rules

- The rules that every change must meet are in [ETHOS.md](ETHOS.md).
- An engine stays outside DRAM and is never changed by it.
- No name of an engine outside its adapter.
- Each call between the interface and the main process is in the preload file. `npm run check:ipc` compares both sides.
