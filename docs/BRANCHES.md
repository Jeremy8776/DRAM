# Branches, and the tree of chats

Go back to any point of a chat and ask something else from there. The first chat stays as it was.

## Branch from a message

Point at a message and press **Branch** under it.

- Under something you asked: the new chat knows what was said before it, and your old words are ready to change.
- Under an answer: the new chat knows everything up to that answer.

In the dialog you write what you ask now. You can also pick another agent, work in a separate copy of the project, take
your "Done when" check along, and read or change what the agent is told first.

Example: the agent built a form with a library that you do not want. Press Branch under that request, change it to "the
same form, without a library", and send. You then have both ways, each in its own chat.

## The tree

Press **Tree** above a chat, or `Ctrl+Shift+Y`. The panel shows what you asked in this chat, and every chat that it came
from or that came from it: branches, hand-overs and reviews. Each one hangs under the turn where it began.

- Press a line to go to that message. A chat whose tab was closed opens again.
- Press **Branch** on a line to go on from the answer to it.

## Good to know

- The files do not go back. What later turns changed is still in the folder. Undo a turn in **Changes**, or branch in a
  separate copy.
- The new agent hears of the chat from DRAM's own record, so any agent can take a branch. It gets about 16,000 tokens at
  most, and the dialog lists what was left out.
- A review has no branches, because a branch could then change files that the review may not.
- A branch of a chat that was deleted keeps its own messages, and the tree begins with it.
