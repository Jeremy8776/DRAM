# Engines

An engine is the agent or the model server that answers a chat. DRAM talks to each one through an adapter in
`src/main/engine/backends/`. Each chat belongs to one engine, and chats with different engines can be open at the same time.

Choose the engine for new chats in the **Agents** window (Ctrl+K, "Agents").

## What works today

| Engine | How DRAM talks to it | What you need |
| --- | --- | --- |
| OpenClaw | Its own gateway on this computer (`openclaw-backend.ts`) | The `openclaw` program, or press Install in Settings, under Engine |
| Hermes | ACP (`acp-backend.ts`) | The `hermes` program, signed in |
| An agent from the public ACP registry | ACP | Press Install, or have the program already. DRAM tests it first, and the test sends no prompt |
| A command of your own | ACP | A program on this computer that speaks ACP |
| A model server (Ollama, LM Studio, LocalAI and others) | The chat API that OpenAI made common (`http-rest-backend.ts`) | Its address and a model, and a key if it wants one |

ACP is the [Agent Client Protocol](https://agentclientprotocol.com/).

## Where the settings are

- **ACP agents** keep their own config, sign-in and models. DRAM saves only the program, its arguments and the result of
  the test. What an agent can set, such as the model or the mode, it sends to DRAM, and DRAM shows it beside the message box.
- **Model servers** are saved with their name, address and model. The key is encrypted, and goes only to the address that
  you typed it for.
- **OpenClaw** keeps its config in `~/.openclaw/openclaw.json`. DRAM writes the model settings there. Settings, under
  Engine, makes and restores copies of it. OpenClaw answers only this computer, unless its `gateway.bind` says otherwise. Then the same
  page tells you.
- **Keys** that you saved in DRAM reach an ACP agent only after your yes. See [Your keys](ONE-BRAIN.md#your-keys).

## Add an adapter

1. Implement `GatewayEngine` from `backend-registry.ts`. These are enough to chat: `isAvailable`, `initialize`, `shutdown`,
   `isConnected`, `executeRequest` and `getModels`.
2. Say in `getCapabilities()` what it can do more. The interface hides the rest.
3. Write the name of the engine only in the adapter. `npm run check:agnostic` checks the interface.
4. Register it in `register-backends.ts` when a real chat works through it, and not before.

An agent that speaks ACP needs no adapter. Add it in the Agents window.
