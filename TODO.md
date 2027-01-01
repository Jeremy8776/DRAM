# DRAM Security-First TODO

> **[SYSTEM DIRECTIVE: SOURCE OF TRUTH]**
> This `TODO.md` document is the absolute source of truth for the DRAM Desktop project. 
> ANY model, agent, or platform interacting with this codebase MUST read this document first to understand the current state, and MUST update it when completing tasks or discovering new technical debt. Do not rely on ephemeral chat history for roadmap context.
>
> **[CURRENT SESSION CONTEXT]**
> *Goal:* Refactor the gateway layer to be agnostic. We are shifting from hardcoded OpenClaw to a multi-backend architecture powered by ACP agents, local daemons, and direct APIs.
> *Current Step (01/01/2027):* One ACP adapter runs agents described as data in `acp-agents.ts`. Hermes is registered, OpenClaw stays the default, and DRAM starts the selected engine at launch. A first real Hermes chat streamed into DRAM. DRAM can list the public registry's agents, with no screen for it yet. Permission requests, stopping and reopening a chat work with a live Hermes. A plain model server works too. Next: stage 2.

This list is prioritized for mission-critical readiness: secure-by-default behavior, multi-backend gateway support, and release hygiene.

## Order of Work (from docs/ETHOS.md)

Each stage is usable on its own. Finish one before starting the next.

1. [x] **Any agent.** One ACP (Agent Client Protocol) adapter, `acp-backend.ts`, replaces the Ollama and NDJSON drafts.
   - [x] Map ACP session updates (text, tool calls, plan, usage) and permission requests to DRAM's chat events.
   - [x] Prove it with Hermes first. On 01/01/2027 one prompt streamed into the DRAM window, with token counts, and quitting left no process behind.
   - [x] Test with a live agent (Hermes, 01/01/2027): a file edit denied and allowed on screen, a reply stopped part way, a chat reopened after a restart, and token counts equal to the agent's own log.
   - [x] Count cached input in the token figures. Agents report it in different ways, so `readUsage` in `acp-translate.ts` works it out from the total.
   - [x] Keep the stop button in view while a reply streams, keep a message sent while the chat's history loads (`chat-history.ts`), and do not show a reply twice when the agent sends it again with notes (`withoutRepeat` in `acp-translate.ts`).
   - [x] Find and start `.cmd` programs on Windows, which most npm agents use (`acp-process.ts`). A path or argument with `"`, `%`, `!` or a line break is refused, because cmd.exe cannot quote it safely.
   - [x] List agents from the public ACP registry (46 on 01/01/2027) and say which are installed (`listAgentOffers` in `acp-registry.ts`). Every entry is checked as untrusted, and the last good list is used offline. Nothing calls it yet: the picker in stage 2 will.
   - [x] Keep `http-rest-backend.ts` for plain model servers, which are not agents. It streams, stops, reports errors and token counts, and keeps the conversation in one file per chat (`chat-files.ts`), because the server forgets it.
   - [x] Try a real chat through it. On 01/01/2027 a reply, a stop, a restart and a follow-up worked in the DRAM window with a local Ollama model, and the app left no process of its own behind. Servers saved under `modelServers.<id>` are registered at launch (`model-servers.ts`).
   - [x] Start the selected engine at launch, not always OpenClaw. Settings pages and the canvas use the selected engine too.
2. [ ] **An interface that asks, not assumes.** Backends report what they can do (sessions, plan, usage, channels, skills) and the interface follows.
   - [ ] The setup wizard and the daemon status still assume OpenClaw, whichever engine is selected.
   - [ ] A stopped turn shows no token count, and neither does the first turn after a chat is reopened.
   - [ ] DRAM's thinking level is not passed to ACP agents. Map it to the agent's `thought_level` option.
   - [ ] The message box shows DRAM's own model setting, not the model the agent uses.
   - [ ] Backend picker in the sidebar, with availability.
   - [ ] A place in Settings to add a model server: address, model (list it with `getModels`) and key. Until then `modelServers.<id>` can only be set by hand.
   - [ ] Show the registry's agents in the picker. Ask before installing or running one, and show the full command. An agent with `match: 'name'` was found only by its program's name, so show its path too.
   - [ ] Agents installed with pnpm, bun, yarn or volta show as not installed (`acp-installed.ts`), and so do downloads whose program name includes the platform, such as `tool-windows-x64.exe`.
   - [ ] OpenClaw-only screens (channels, devices, daemon) appear only for a backend that has them.
   - [ ] Lower the limit in `scripts/check-agnostic.cjs` with every change. Target: 0.
3. [ ] **Make it yours.** One registry for panels, commands, settings pages and themes, used by DRAM itself and by files in the user's folder.
   - [ ] Themes first: one file of tokens, live preview, reload on save, contrast check, reset.
   - [ ] Then layout and shortcuts, a command palette, and last, panels with declared and approved powers.
   - [ ] Safe mode that starts without user files.
4. [ ] **One brain.** Set up skills, memory, rules, tools (MCP) and keys once, for every backend that supports them.
5. [ ] **The highlights.** Hand over a conversation between agents, compare two agents, session tree, one review view, comment on canvas and diffs, skills suggested from finished work.

## P0 - Critical Bug Fixes (Blockers)

- [x] Fix `await` inside synchronous `.map()` in `gateway-switcher.ts`:
  - [x] `getEngines` handler returns array of Promises, not resolved booleans.
  - [x] Replace with `Promise.all(engines.map(async engine => ...))`.
- [x] Fix `ipc-bridge.ts` hardcoding OpenClaw-specific WS check on `socket:connect`:
  - [x] `dramEngine.ws.readyState === 1` is OpenClaw-specific — breaks all other backends.
  - [x] Introduce a backend-agnostic `isConnected()` method on the `GatewayEngine` interface.
- [x] Fix IPC handler stacking risk in `ipc-bridge.ts`:
  - [x] `ipcMain.on('socket:connect')` and `socket:send` can stack on re-register.
  - [x] Guard with `ipcMain.removeAllListeners` before re-registering handlers.
- [ ] Fix hardcoded port 18789 in CSP and security guards:
  - [ ] Port appears in `index.ts` (CSP headers, `isInternalUrl`), `index.html` (meta CSP), `gateway.ts` fallback.
  - [ ] Derive port dynamically from the active gateway URL stored in settings.
- [ ] Fix `gateway:patchConfig` double-encoded JSON (`JSON.stringify(patch)` inside a JSON payload).
- [ ] Fix `getSetting()` duplication in `settings.ts` renderer:
  - [ ] Two identical copies in `loadUserSettings()` and `syncSettingsPageUI()`.
  - [ ] Extract to a shared module-level helper.

## P0 - Security and Safety (Blockers)

- [ ] Enforce outbound payload caps before `chat.send`:
  - [x] ~~Hard cap single attachment bytes to engine limits.~~
  - [x] ~~Hard cap total websocket frame payload to avoid `1009 Max payload size exceeded`.~~
  - [x] ~~Reject send with actionable UI error before transport failure.~~
- [ ] Centralize model-aware attachment policy:
  - [ ] Keep per-model limits in one module (size, count, modality).
  - [ ] Add explicit fallback defaults when model metadata is missing.
- [ ] Secret handling verification:
  - [ ] Audit logs for accidental key/token emission paths.
  - [ ] Add automated test asserting API keys never enter persisted config payloads.
  - [ ] Add redaction coverage for new IPC/model routes.
- [ ] Network exposure hardening:
  - [ ] Confirm gateway binds to loopback only (`127.0.0.1`/`::1`) by default.
  - [ ] Add user-facing warning/consent gate for any non-loopback bind mode.

## Phase 2: Multi-Backend Architecture (The Agnostic Engine)
**Goal:** Remove hardcoded OpenClaw dependencies and implement a `BackendRegistry` that can route traffic to multiple local/remote AI runtimes, supporting both universal launchers and standalone daemons.

- [x] **Create `src/main/engine/backends/backend-registry.ts`**
  - [x] Implement dynamic registration of gateway engines based on the `GatewayEngine` interface.
  - [x] Support two primary lifecycle models:
    1. **Universal Runner Backends:** Agents that DRAM starts and stops itself, over ACP.
    2. **Standalone Daemon Backends:** Independent gateway services (NanoClaw, Portkey, LocalAI).
  - [x] Add logic to store and retrieve active backend preferences from user settings.

- [x] **Implement Protocol Adapters**
  - [x] Extract OpenClaw logic into `openclaw-backend.ts` (WebSocket protocol).
  - [x] Build `http-rest-backend.ts` for OpenAI-compatible model servers (Ollama, LM Studio, LocalAI).
  - [x] Build `acp-backend.ts` for any agent that speaks ACP. It replaced the Ollama and NDJSON drafts.

- [x] **Refactor `src/main/ipc-bridge.ts`**
  - [x] Decouple `socket:connect`, `socket:send`, and `socket:status` from the hardcoded WebSocket implementation.
  - [x] Route IPC calls through `backendRegistry.getCurrentEngine().executeRequest(...)`.
  
- [ ] **Update CSP & Security Headers**
  - Remove hardcoded `ws://127.0.0.1:18789` from `index.ts`.
  - Dynamically update CSP based on the active backend's connection requirements.
  - [x] Reads selected backend from settings on init (`register-backends.ts`).
- [ ] Extend `GatewayEngine` interface to include `getConfig(): object` (`isConnected()` is done).
- [x] Remove `engine/runtime.ts`. The bridge now asks the active engine whether it is installed.
- [x] Background start and quit in `src/main/index.ts` use the selected engine.
- [ ] Rename `app:discoverOpenClaw` IPC to `app:discoverBackend` with backend-type parameter.
- [ ] Remove OpenClaw install flow from `ui-loader.ts` onboarding — replace with backend selection step.

### UI — Sidebar Gateway Indicator (Top-Left Dropdown)

- [ ] Add backend selector to the existing connection popover in `sidebar.ts`:
  - [ ] Dropdown listing available registered backends.
  - [ ] Selecting an entry calls `gateway:switchEngine` IPC.
  - [ ] Current backend name displayed in popover header.
  - [ ] Call `window.dram.gateway.getEngines()`, `switchEngine()` and `onEngineChanged()` from the renderer (preload API is ready).
- [ ] Show availability status per backend in dropdown (available / unavailable).
- [ ] Show active backend in the indicator tooltip.

### UI — Settings → Gateway Tab

- [ ] Rename Gateway tab to "Backend" or "Engine".
- [ ] Replace OpenClaw-specific section with a generic backend management panel:
  - [ ] Backend type selector (radio/dropdown): OpenClaw, Claude Code, Codex, Ollama, Pi, Custom.
  - [ ] Per-backend config forms shown/hidden based on selection:
    - [ ] OpenClaw: gateway endpoint, token, version, install/update, backup/restore.
    - [ ] Claude Code: executable path, auth token, model override.
    - [ ] Codex: API key, endpoint URL, model.
    - [ ] Ollama: host URL (`http://localhost:11434`), selected model.
    - [ ] Pi: API key, endpoint.
    - [ ] Custom: URL, auth type (none/bearer/basic), headers JSON.
  - [ ] "Test Connection" button per backend.
  - [ ] Connection status indicator per backend.
- [ ] Add "Connection Quality" metric to the gateway popover (latency, last ping).

## P1 - Reliability and UX

- [ ] Attachment robustness:
  - [ ] Improve image optimization strategy for large PNGs (target bytes + transport budget).
  - [ ] Add clear user status: `optimized`, `skipped`, and exact reason.
- [ ] Reconnect behavior:
  - [ ] Preserve pending UI state cleanly after WS reconnect.
  - [ ] Avoid duplicate retries for one failed oversized send.
- [ ] Update channel hardening:
  - [x] ~~Add GitHub release/version listener to detect new app versions.~~
  - [x] ~~Enable auto-update check on app launch (with safe defaults + user control).~~
  - [ ] Add rollback flow in Settings for failed/bad updates.
- [ ] Plugin/Skill validation:
  - [ ] Add A/B testing harness for plugins and skills.
  - [ ] Verify experiment telemetry and fallback behavior are working end-to-end.
- [ ] Model cache in `models.ts` IPC is global module-level state — fix:
  - [ ] Cache must be invalidated when backend switches.
  - [ ] Cache must be per-backend (Ollama models ≠ Anthropic models).

## P1 - Quality Gates

- [ ] Make CI green:
  - [ ] Fix failing `test/plugins-ipc.test.js` model payload shape expectation.
  - [ ] Keep `npm test` fully passing.
  - [ ] Reduce lint warnings to zero or explicitly codify allowed warnings.
- [ ] Release/tag hygiene:
  - [ ] Only create release tags from commits that already passed CI on `main`.
  - [x] ~~Add a pre-tag check script (`typecheck`, `test`, build smoke) and document required order.~~
  - [ ] If a tagged release fails, cut a new patch tag instead of reusing the failed tag.
- [ ] Add pre-release gate script:
  - [ ] `check:loc`
  - [ ] `lint`
  - [ ] `test`
  - [ ] build smoke
- [x] ~~Installer coverage:~~
  - [x] ~~Build and verify installer artifacts for each supported OS release:~~
    - [x] ~~Windows installer/portable~~
    - [x] ~~Linux AppImage + deb~~
    - [x] ~~macOS dmg + zip~~

## P2 - Architecture / Refactor

- [x] ~~LOC policy compliance (warn >500, fail >700):~~
  - [x] ~~Refactor oversized modules to pass `npm run check:loc`.~~
  - [x] ~~Keep all source files below warn threshold.~~
- [ ] LOC audit — flag borderline files for splitting:
  - [ ] `skills-installers.ts` (41KB — almost certainly over 700 LOC — AUDIT NOW).
  - [ ] `settings.ts` (590 lines — 12 lines from hard limit — SPLIT BEFORE NEXT ADDITION).
  - [ ] `rate-limits.ts` (21KB — audit LOC count).
  - [ ] `chat-handler.ts` (19KB — audit LOC count).
  - [ ] `wizard.ts` (19KB — audit LOC count).
- [ ] Move `normalizeModelId` / `toProviderModelId` into `src/shared/` — currently duplicated in:
  - [ ] `src/renderer/app.ts`
  - [ ] `src/main/ipc/gateway.ts`
  - [ ] Potentially others.
- [ ] Extract `getSetting()` helper (duplicated in renderer's `settings.ts`) into shared utility.

## P2 - TypeScript Migration Program

- [x] ~~Execute migration plan in `docs/typescript-migration-plan.md`.~~
- [ ] Phase 0 (Foundation):
  - [x] ~~Add root `tsconfig.base.json`.~~
  - [x] ~~Add root `tsconfig.json`.~~
  - [x] ~~Add `npm run typecheck`.~~
  - [x] ~~Wire non-blocking CI typecheck job.~~
- [ ] Phase 1 (Contracts):
  - [x] ~~Create `src/shared/types` for IPC/socket/canvas/engine contracts.~~
  - [ ] Add runtime guard coverage for boundary payloads.
- [ ] Phase 2 (Main + Preload):
  - [ ] Convert `src/main` and `src/preload` critical boundary files first.
  - [ ] Keep security tests green through conversion.
- [ ] Phase 3 (Renderer Core):
  - [ ] Convert `state`, `socket`, `chat-handler`, `canvas`, `wizard-logic`, `usage-data`.
  - [ ] Replace implicit any payload paths.
- [ ] Phase 4 (Renderer Surface):
  - [ ] Convert listeners/components/settings tabs.
  - [ ] Enforce TS for all new renderer modules.
- [ ] Phase 5 (Strictness + CI):
  - [ ] Enable strict compiler options in stages.
  - [ ] Make `typecheck` required in CI and release workflows.
  - [ ] Execute full file-by-file sweep from `docs/typescript-sweep.md`.

## P2 - Documentation

- [ ] Update `README.md`:
  - [ ] Add explicit security model section (key handling, local-only ports, redaction).
  - [ ] Replace "OpenClaw dependency" language with "multi-backend gateway" architecture.
  - [ ] Document supported backends and their prerequisites.
  - [x] ~~Link this TODO as project roadmap.~~
- [ ] Add `RELEASE_CHECKLIST.md` for consistent private/public release flow.
- [ ] Add `BACKENDS.md` documenting each supported backend, its config schema, and setup steps.

## GitHub Prep Checklist (Current Branch)

- [ ] Confirm large staged deletions are intentional before release commit.
- [ ] Commit in focused slices (security, backend-abstraction, UX, docs).
- [ ] Tag a pre-release after test/lint/build pass.
