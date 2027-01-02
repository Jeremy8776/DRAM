# One brain

What you set up once, for every agent in DRAM. Each part is a plain file in `.dram` in your home folder. DRAM reads it
there and gives it to the agent. It writes nothing in the folders of an agent.

## Your rules

How you want every agent to work, in plain words. For example: "Answer in British English" or "Ask me before you add a
dependency".

1. Open Settings, Workspace, and press **Open the file** at Your rules. DRAM makes `.dram/AGENTS.md` when there is none.
2. Write your rules below the note and save.
3. Open a new chat. It has them.

Rules for one project belong in an `AGENTS.md` in that project. Most agents read that file by themselves. Your own rules
tell the agent that the project comes first.

| What you talk to | How it gets your rules |
| --- | --- |
| An agent that takes instructions over ACP (`systemPrompt`) | With its own instructions, each time that the chat is opened |
| Any other ACP agent | Once, below your first message in a new chat. DRAM does not show them as your words |
| A model server | With each message, as they are at that moment |
| An engine with rules of its own | Not from DRAM. Settings names it |

- A change counts for new chats. An open chat keeps the rules that it began with.
- A command of the agent, such as `/plan`, goes out alone. The rules then go along with your next message.
- The file can have 32 KB. When it is too big, or is not plain text, no rules go out, and the chat says why.
- The agent sees your rules, and so does the company behind its model. Do not write a key or a password there.
- Rules are a request to the model. They do not stop an agent from doing something.

## Your tools

One list of tool servers (MCP), in `.dram/mcp.json`. See [the README](../README.md#tool-servers-mcp).
