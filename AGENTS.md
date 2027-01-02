# Working on DRAM

DRAM is the front end for any agent: modular, agnostic, shared, polished and easy to make your own.

1. Read [docs/ETHOS.md](docs/ETHOS.md) before designing or changing anything. Its five tests decide whether a
   change is right.
2. Read [TODO.md](TODO.md) for the current state and order of work. Update it when something lands.
3. Never write a backend's name outside its adapter in `src/main/engine/backends/`. Ask the active backend
   what it can do. Existing mentions are debt to pay down, not a pattern to copy.
4. Register a backend only when a real chat works through it.

Before a commit: `npm run typecheck`, `npm run lint`, `npm run test`, `npm run check:loc` and
`npm run check:agnostic`.
