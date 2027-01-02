# The first start

The first time, DRAM asks one thing: what should it talk to?

- The page lists the agents that DRAM finds on this computer. If there is only one, it is chosen. If there are more, you choose.
- **Find more agents** opens the Agents window with the public list. You see what each agent needs, and where it comes from, before DRAM downloads anything.
- **Add a model server** is for a server with the OpenAI chat API, such as a local one. DRAM asks it only for its list of models.
- New chats work in the folder that you see there. Press **Choose another** to change it.
- **Start** starts the agent that you chose. If it does not start, nothing changes, and the page says why.
- **Set up later** opens DRAM as it is.

Before you press a button, DRAM downloads nothing and does not ask the public list.

To see the page again, press Ctrl+K and type "Choose an agent and a folder".

To see DRAM as a new user does, from the source code: `npm run dev:fresh`. It starts in an empty data folder of its own, and leaves your own DRAM and agents alone.
