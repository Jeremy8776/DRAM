# DRAM Desktop

[![License: MIT](https://img.shields.io/badge/License-MIT-black.svg)](#license)
[![Windows](https://img.shields.io/badge/Windows-Installer-0078D4?logo=windows&logoColor=white)](https://github.com/Jeremy8776/DRAM/releases/latest)
[![macOS](https://img.shields.io/badge/macOS-Installer-111111?logo=apple&logoColor=white)](https://github.com/Jeremy8776/DRAM/releases/latest)
[![Linux](https://img.shields.io/badge/Linux-Installer-FCC624?logo=linux&logoColor=black)](https://github.com/Jeremy8776/DRAM/releases/latest)
[![All Assets](https://img.shields.io/badge/All-Release_Assets-7c3aed)](https://github.com/Jeremy8776/DRAM/releases/latest)

DRAM is one front end for any AI agent: modular, agnostic, shared, and easy to make your own.
It is also the runtime orchestration layer for the DataCert local AI stack.
It manages API daemons, local models, hosted model calls, routing, logs, queues, and process health while preserving [OpenClaw][openclaw-repo] as an external engine.

> [!IMPORTANT]
> **Alpha Release**: This project is in alpha. Expect active iteration, rapid change, and occasional breaking behavior while architecture and UX are being hardened.

## Part of the DataCert AI Ecosystem

DRAM is one part of a three-repo local AI stack:

| System | Role |
|--------|------|
| **AI Model DB** | Registry and directory for models, providers, capabilities, MCP servers, skills, and install metadata |
| **Context Engine** | Context control plane for memory, rules, skills, modes, generated manifests, and cross-tool deployment |
| **DRAM** | Runtime orchestration layer for API daemons, local models, hosted model calls, routing, logs, queues, and process health |

> AI Model DB knows what exists. Context Engine decides what context is active. DRAM runs and routes the systems that execute it.

See [docs/ECOSYSTEM.md](docs/ECOSYSTEM.md) for the system boundaries.

## Quick Links

- [Screenshots](#screenshots)
- [Getting Started](#getting-started)
- [Documentation](#documentation)
- [Build and Release](#cicd-and-release)
- [Security Model](#security-model)
- [Roadmap](#roadmap)
- [TODO.md](TODO.md)

## Mission

- Be the front end for whichever agent you choose. [OpenClaw][openclaw-repo] works today and more are on the [roadmap](TODO.md).
- Combine the best ideas from other agent tools in one polished place.
- Let you change themes, layout, commands and panels without forking DRAM.
- Keep security and local control as first-class constraints.

The rules behind this are in [docs/ETHOS.md](docs/ETHOS.md).

## At a Glance

| Area | What DRAM Does | Why It Matters |
| --- | --- | --- |
| Engine Model | Uses [OpenClaw][openclaw-repo] as an external runtime | No forked engine maintenance burden |
| Security | Local-first operation, secure credential handling, hardened IPC boundaries | Lower risk of key leakage and unsafe cross-process access |
| Workflow | Chat, voice, canvas, file-based iteration | Faster build-edit-test loops in one desktop surface |
| Portability | Windows, Linux, and macOS build paths with CI/CD | Cleaner release operations and repeatable builds |

## Key Features

### Secure and Private

- Local-first architecture; user data stays on the machine by default.
- OS keychain integration for credential storage.
- Strict process boundaries (main, preload, renderer) with controlled IPC.
- CSP and renderer hardening to reduce injection risk.

### Advanced Chat and Workspace

- Multi-model routing through [OpenClaw][openclaw-repo].
- Tabbed chat sessions and session-aware workflows.
- Voice mode support.
- File attachments and workspace-linked interactions.
- **Changes** shows what an agent did to your files, for one turn or the whole chat. Undo everything, one file or one part, tick what you looked at, and write a note on any line.
- Canvas for code previews, generated content, and edit iterations. Press **Comment**, point at a button on a page or at a line of code, and write what the agent should change there.

### Symbiotic [OpenClaw][openclaw-repo] Integration

- Auto-discovery of existing [OpenClaw][openclaw-repo] installation and config.
- Non-destructive config adoption.
- Bidirectional sync between CLI-side changes and desktop state.
- Gateway-managed runtime connection with reconnect behavior.

## How It Works

DRAM does not replace [OpenClaw][openclaw-repo]. It runs as a desktop layer that talks to the [OpenClaw][openclaw-repo] gateway.

```text
+-------------------------------------------------------------+
| DRAM Desktop (Electron)                                     |
|                                                             |
|  +------------------+   +------------------+                |
|  | Renderer UI      |   | Canvas / Voice   |                |
|  | Chat / Settings  |   | File UX          |                |
|  +------------------+   +------------------+                |
|             |                          |                    |
|             +------------ IPC ---------+                    |
|                          |                                  |
|                    Main / Preload                           |
+--------------------------|----------------------------------+
                           | WebSocket / mgmt requests
+--------------------------v----------------------------------+
| External engine (gateway)                                   |
| Gateway | Agents | Plugins | Models | Skills | Config       |
+-------------------------------------------------------------+
```

## User Flows

### Existing [OpenClaw][openclaw-repo] User

1. Launch DRAM.
2. Choose [OpenClaw][openclaw-repo] on the first page.
3. DRAM uses the same engine and config, and your CLI workflow goes on as before.

### New User

1. Launch DRAM.
2. Choose one of the agents on your computer, find another one, or add a model server. DRAM downloads nothing before you say so.
3. Choose the folder that new chats work in, and press **Start**. See [the first start](docs/FIRST-START.md).

## Screenshots

| Fresh Chat | Canvas (Code) | Canvas (Render) |
| --- | --- | --- |
| [<img src="docs/screenshots/Fresh-chat.png" alt="Fresh Chat" width="100%">](docs/screenshots/Fresh-chat.png) | [<img src="docs/screenshots/Canvas-code.png" alt="Canvas Code" width="100%">](docs/screenshots/Canvas-code.png) | [<img src="docs/screenshots/Canvas-render.png" alt="Canvas Render" width="100%">](docs/screenshots/Canvas-render.png) |
| Voice (Fullscreen) | Settings | Usage |
| [<img src="docs/screenshots/Voice-fullscreen.png" alt="Voice Fullscreen" width="100%">](docs/screenshots/Voice-fullscreen.png) | [<img src="docs/screenshots/Settings.png" alt="Settings" width="100%">](docs/screenshots/Settings.png) | [<img src="docs/screenshots/Usage.png" alt="Usage" width="100%">](docs/screenshots/Usage.png) |
| Gateway Info | Fallback Hover |  |
| [<img src="docs/screenshots/Gateway-info.png" alt="Gateway Info" width="100%">](docs/screenshots/Gateway-info.png) | [<img src="docs/screenshots/Fallback-hover.png" alt="Fallback Hover" width="100%">](docs/screenshots/Fallback-hover.png) |  |

Click any image to open full size.

## Getting Started

### Prerequisites

- Node.js 22.12+
- npm 9+
- An agent or a model server to talk to. DRAM can find or get one after you start it.

### Install and Run

```bash
git clone https://github.com/Jeremy8776/DRAM.git
cd DRAM
npm install
npm run dev
```

### Build

```bash
npm run build
```

Platform-specific build commands are available:

```bash
npm run build:win
npm run build:linux
npm run build:mac
```

Expected installer outputs:

- Windows: NSIS setup `.exe` + portable `.exe`
- Linux: `.AppImage` + `.deb`
- macOS: `.dmg` + `.zip` (macOS 13 or later)

Build output is written to `dist/`.

## Configuration

DRAM interoperates with [OpenClaw][openclaw-repo] configuration at:

- macOS/Linux: `~/.openclaw/openclaw.json`
- Windows: `%USERPROFILE%\.openclaw\openclaw.json`

Behavior:

- DRAM watches and syncs config changes.
- DRAM writes config in compatible [OpenClaw][openclaw-repo] format.
- CLI and desktop remain aligned.

### Your rules, skills and memory

Write how you want every agent to work once, in `~/.dram/AGENTS.md`, put your skills in `~/.dram/skills`, and keep what every agent should remember in `~/.dram/MEMORY.md`. See [One brain](docs/ONE-BRAIN.md).

### Tool servers (MCP)

Write your tool servers once, in `~/.dram/mcp.json` (Windows: `%USERPROFILE%\.dram\mcp.json`). DRAM gives them to every
agent that it runs over ACP. The shape is the `mcpServers` list that many tools use:

```json
{
  "mcpServers": {
    "files": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "C:\\Projects"] },
    "issues": {
      "type": "http",
      "url": "https://tools.example.com/mcp",
      "headers": { "Authorization": "Bearer ${secret:ISSUES_TOKEN}" }
    }
  }
}
```

- DRAM shows each entry and asks before its first use, and again after any change to it.
- Do not write a key in the file. Write `${secret:NAME}` in `env` or `headers`. DRAM asks for the value once and keeps it
  encrypted.
- Settings, under One brain, shows the list, and the secrets at Your keys. There you can add, change, turn off or remove a server,
  replace or delete a secret, and take back your approval of a server. "Test" shows the tools of a server. DRAM writes it to the same file, and leaves the
  rest of the file as it is.
- A saved change counts for the next chat that opens. An open chat keeps the servers it has.
- A server that cannot be used is left out, and the chat says which one and why. `"disabled": true` leaves one out quietly.
- DRAM never reads tool servers from a project folder. An engine with its own tools keeps them and does not use this list.

## Development

### Repository Layout

```text
src/
  main/                 Electron main process
  preload/              Context bridge and safe API surface
  renderer/             Frontend modules and styles
packages/
  dram-plugin/          DRAM plugin package
scripts/                Tooling, checks, and maintenance helpers
test/                   Security and IPC test suites
.github/workflows/      CI, CD, and release automation
TODO.md                 Roadmap and hardening plan
```

### Key Commands

- `npm run dev`
- `npm run lint`
- `npm run test`
- `npm run check:ipc`
- `npm run check:loc`
- `npm run build`

## CI/CD and Release

- `ci.yml`: lint, tests, and LOC guard.
- `cd.yml`: build artifacts for Windows, Linux, and macOS on `main` and manual trigger.
- `release.yml`: tag-based release (`v*.*.*`) with multi-platform artifacts published to GitHub Releases.

## Documentation

- [Documentation Hub](docs/README.md)
- [Architecture](docs/architecture.md)
- [Security](docs/security.md)
- [Release Process](docs/release.md)
- [Contributing](docs/contributing.md)
- [Machine-readable context](llms.txt)

## Security Model

Security is a core mission requirement.

- Sensitive keys are kept out of renderer and protected through secure storage patterns.
- IPC surfaces are explicit and audited.
- External access is constrained; loopback gateway usage is default.
- Project includes security tests and path guard tests.

## Troubleshooting

### [OpenClaw][openclaw-repo] Not Found

- Confirm CLI is on PATH (`where openclaw` on Windows, `which openclaw` on macOS/Linux).
- Verify `~/.openclaw/openclaw.json` exists and is valid.
- Restart DRAM after install/config changes.

### Config Validation Errors

If [OpenClaw][openclaw-repo] reports unknown config keys, run:

```bash
openclaw doctor --fix
```

Then restart DRAM.

### Attachment and Payload Errors

If you hit websocket max payload or model attachment limits:

- Reduce image/file size before send.
- Prefer lower-size formats for large screenshots.
- Use model-appropriate attachment behavior when multimodal limits apply.

## FAQ

### Does DRAM replace OpenClaw?

No. DRAM is an add-on desktop layer that integrates with [OpenClaw][openclaw-repo].

### Is DRAM local-first?

Yes. DRAM is designed for local-first operation and secure local credential handling.

### Can DRAM build for Windows, Linux, and macOS?

Yes. The project includes platform-specific builds and multi-platform GitHub workflows.

## Roadmap

Use [TODO.md](TODO.md) for the current implementation and hardening checklist, including modularity, security, and release-readiness milestones.

## Acknowledgements

DRAM is built to extend the [OpenClaw][openclaw-repo] ecosystem. Credit to the [OpenClaw][openclaw-repo] project and community.

## License

MIT

[openclaw-repo]: https://github.com/openclaw/openclaw
