# The first start

The first time, DRAM asks one thing: what should it talk to?

- The page lists the agents that DRAM finds on this computer. If there is only one, it is chosen. If there are more, you choose.
- **Find more agents** opens the Agents window with the public list. You see what each agent needs, and where it comes from, before DRAM downloads anything.
- **Add a model server** is for a server with the OpenAI chat API, such as a local one. DRAM asks it only for its list of models.
- New chats work in the folder that you see there: `DRAM` in Documents, or in your home folder when this computer has no Documents folder that DRAM can use. Press **Choose another** to change it.
- **Start** starts the agent that you chose. If it does not start, nothing changes, and the page says why.
- **Set up later** opens DRAM without an agent. You can choose one at any time, with the Agent button above a chat.

Before you press a button, DRAM downloads nothing and does not ask the public list. Until you choose an agent, DRAM starts none, also after a restart. So no agent writes its own files in your home folder.

After that, DRAM starts your agent each time it opens. If you used DRAM before this page existed, it goes on with the agent that you had.

To see the page again, press Ctrl+K and type "Choose an agent and a folder".

To see DRAM as a new user does, from the source code: `npm run dev:fresh`. It starts in an empty data folder of its own, and leaves your own DRAM and agents alone.
