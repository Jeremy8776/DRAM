# Teams of agents

Give one goal to several agents. A lead splits it into tasks, you approve the plan, and the agents work at the same time.

## Start a team

Press **Team** above a chat, or run "Start a team of agents" from the commands (`Ctrl+K`).

1. Write the goal, and choose the project.
2. Choose the lead, who may get a task, and how many may work at the same time.
3. Press **Start**. The lead reads the project and writes a plan. Nobody else has started yet.
4. Read the plan. You can change, add and take out tasks, give a task to another agent, and say which tasks wait for
   which.
5. Press **Start tasks**.

You can also write the tasks yourself, without a plan from the lead.

Example: "A page with the opening hours, in the style of the site". The lead makes three tasks: the data, the page, and
the link in the menu. The data and the link start at once, and the page waits for the data.

## Follow the work

The **Team** panel (`Ctrl+Shift+U`) shows each task, with its agent, the time, and what the agent does now. Tasks that
need you stand first. Make the panel wide, and the groups stand beside each other.

- **Needs you**: the agent asks something, it got stuck, or its work does not fit with the rest. The card says why, and
  you can allow an action or answer the agent there. You can also open the chat, try again with the same or another
  agent, or count the task as done. When two tasks changed the same lines, only a new try helps.
- **Pause**: what is at work goes on, and nothing new starts.
- **Stop all**: every agent of the team stops now.

Each task is a normal chat. You can open it, read everything that DRAM told the agent, and write to the agent yourself.
After a new try, the card still leads to the earlier one.

The list of chats has one row for a team, which says how far it is. A task has a row of its own only while it needs you.

## Where the work goes

- The team has its own copy of the project, and each task works in a copy of that. Two agents never write in the same
  folder.
- DRAM puts finished work into the team's copy, one task at a time. When two tasks changed the same lines, nothing is
  overwritten: the second one waits for you.
- When all tasks are done, the lead checks the whole, if you chose that.
- **Your project stays as it is until you press "Bring back"**, and there you see every change first.
- After that, **Tidy up** deletes the chats of the tasks and their copies. It asks you first, and a copy that still holds
  work of its own stays.

If the chat has a "Done when" check, each task has to pass it in its own copy.

## Good to know

- A team needs agents that work in a folder. One agent is enough: it can do several tasks at the same time.
- Each agent uses tokens of its own. The panel shows the total of the tasks, when the agents report it.
- After a restart nothing goes on by itself. The team is paused, and a task that was at work waits for you.
- A separate copy is not a sandbox. Files that git ignores, such as installed packages, are not in it, unless the project
  names them in a `.worktreeinclude` file.
- At most 12 tasks, and 6 agents at the same time.
