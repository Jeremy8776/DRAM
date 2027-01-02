# One brain

What you set up once, for every agent in DRAM. Each part is a plain file in `.dram` in your home folder. DRAM reads it
there and gives it to the agent. It writes nothing in the folders of an agent.

All of it is on one page: **Settings, One brain**. The button with the layers at the left, or `Ctrl+3`, opens it.

## Your rules

How you want every agent to work, in plain words. For example: "Answer in British English" or "Ask me before you add a
dependency".

1. Open Settings, One brain, and press **Open the file** at Your rules. DRAM makes `.dram/AGENTS.md` when there is none.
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

## Your skills

A skill says how to do one kind of work, such as "how we write release notes". It is a folder with a `SKILL.md`, as in the
open standard [Agent Skills](https://agentskills.io/specification), so a skill from another tool works here too.

1. Open Settings, One brain, and press **Make one** at Your skills. DRAM writes an example and opens it.
2. Change the name, the description and the steps, and save. The name of the folder must be the same as the name.
3. Open a new chat. The agent hears of the skill, and reads it when a task fits the description.

DRAM looks in two folders in your home folder, and in the folders inside them:

- `.dram/skills`, your own folder for DRAM.
- `.agents/skills`, which many tools share.

**An agent can propose a skill.** After a piece of work in several steps, it can end its reply with a skill for it. DRAM
shows the name below the reply. Press **Read it**, read all of it, and press **Save this skill** if you agree. To ask for one
yourself, use the command **Ask for a skill from this chat** (`Ctrl+K`). It puts the request in the message box, and you send it.

- A proposal is a code block with the word `skill` that holds a whole `SKILL.md`. That is plain text, so it needs no tool.
- Read it with care. An agent can have it from a page or a file that somebody else wrote, and every agent can follow it from
  then on.
- DRAM saves it in `.dram/skills`, and never over a skill that you have. To change one, open its file.
- A skill with more than 16,000 characters, without a right name or description, or with hidden characters is not offered. It
  stays in the reply as text.
- You can turn proposals off in Settings. New chats then do not tell the agent about them, which saves about 200 tokens.
- A model server cannot read files, so it is not told. The command works there too.

**Do you have skills somewhere else?** Put a link to that folder in `.dram/skills`, and keep one copy. On Windows:

```powershell
New-Item -ItemType Junction -Path "$HOME\.dram\skills\mine" -Target "C:\path\to\your\skills"
```

- An agent gets the name, the description and the place of each skill, with your rules. It does not get the steps until it
  reads the file.
- Most agents ask you before they read a file outside the folder of the chat. DRAM does not give them that right for you,
  because it would let them change your skills too.
- A skill can have programs in it. DRAM runs none of them. An agent can, in the same way as any other command.
- **Turn off** keeps a skill out of new chats. The file stays as it is.
- Of two skills with one name, the one in `.dram/skills` is used. An agent that looks in `.agents/skills` by itself hears of
  those skills twice.
- The list can have about 24,000 characters. When it is longer, DRAM shortens the descriptions first. What still does not
  fit is left out, and the chat says how many.
- A model server cannot read files, so it gets no skills. An engine with skills of its own keeps those.
- Skills in a project are for the agent to find. DRAM does not list them.

## Your memory

What every agent should remember about you and your work, such as "I write dates as dd/mm/yyyy". It is one file,
`.dram/MEMORY.md`, with one line for each thing.

There are three ways to add a line:

- In Settings, One brain, press **Add a line** at Your memory. The command **Add a line to your memory** (`Ctrl+K`) does the same.
- An agent proposes one. DRAM shows the whole line below the reply, and it is kept only when you press **Add**.
- Open the file and write.

Agents, and model servers, get the memory in the same way as your rules, so a new line counts for new chats.

- An agent proposes a line by ending its reply with a line that starts with `[memory]`. That is plain text, so it works with
  every agent and every model. DRAM takes the line out of the reply and shows it with the button.
- Read a proposal before you add it. An agent can have it from a page or a file that somebody else wrote, and every agent gets
  it from then on.
- You can turn proposals off in Settings. New chats then do not tell the agent about them, which saves about 100 tokens.
- DRAM only adds at the end of the file, and never adds the same line twice. To change or remove a line, open the file.
- The file can have 16 KB. When it is full, DRAM adds nothing and says so. When it is too big, or is not plain text, no agent
  gets it, and the chat says why.
- Do not write a key or a password there. The companies behind your agents see what is in it.
- An engine with a memory of its own keeps that one. Settings names it.

## Your tools

One list of tool servers (MCP), in `.dram/mcp.json`. See [the README](../README.md#tool-servers-mcp).

## Your keys

A key is a password for a service, for example for a model or a map. DRAM keeps each one once, encrypted on this
computer. Your tool servers and your agents both use this one list.

1. Open Settings, One brain, and press **Add...** at Your keys. Type a name and the key.
2. Press **Give to an agent...** beside it. Choose the agent, and the name of the variable in which it looks for the key.
   The documents of the agent say which name that is, for example `SERVICE_API_KEY`.
3. DRAM shows the key's name, the agent and the variable, and asks. Press **Give it**.

The agent gets the key each time that DRAM starts it. If it runs already, press **Start it again...** beside its name.

- **Take back** stops it from the next start. **Delete** takes the key from everyone. The key itself still works at the
  service, so turn it off there too if someone else may have it.
- DRAM never shows a key again after you save it, and it takes a key out of what an agent says.
- The agent, and each program that it runs, can read its keys and use them. DRAM cannot stop an agent from sending one
  somewhere, or from writing it in another form. Give a key only to an agent that you trust with it.
- An agent that runs in DRAM through its own program can get one. A model server and OpenClaw keep their own keys, and
  the page says which those are.
