# DRAM Security-First TODO

> **[SYSTEM DIRECTIVE: SOURCE OF TRUTH]**
> This `TODO.md` document is the absolute source of truth for the DRAM Desktop project. 
> ANY model, agent, or platform interacting with this codebase MUST read this document first to understand the current state, and MUST update it when completing tasks or discovering new technical debt. Do not rely on ephemeral chat history for roadmap context.
>
> **[CURRENT SESSION CONTEXT]**
> *Goal:* Refactor the gateway layer to be agnostic. We are shifting from hardcoded OpenClaw to a multi-backend architecture powered by ACP agents, local daemons, and direct APIs.
> *Current Step (02/01/2027):* One ACP adapter runs agents described as data in `acp-agents.ts`. Hermes is registered, a new user has no engine until they choose one, and DRAM starts the chosen engine at launch. A first real Hermes chat streamed into DRAM. The user can add any agent from the public registry, or their own command, after a test that sends no prompt. OpenCode passed that test and answered a live prompt with a local model. Permission requests, stopping and reopening a chat work with a live Hermes. A plain model server works too. Stage 0 is done. The interface shows each agent's own model, title and context size, and keeps a record of the work in each reply. Every ACP agent gets the user's one list of tool servers. The agent's own options, commands and context meter are beside the message box. A list of the open chats puts the ones that need the user first, and each question is asked in its own chat. The user can see what each turn changed in the chat's folder, and undo it. A command of the user's own can say when the work is done. Work can be handed over to a new chat with any agent, also for a review. A chat can work in a separate copy of a git project, and the user brings the work back. Two agents can get the same message, each in its own copy, and the user keeps one. The chat shows an agent's notices, its summaries of older messages, its written plans and its subagents. Themes, shortcuts and layout are the user's own files, and a palette lists every command. The user can add panels of their own, which DRAM asks about before they get any power. The user's rules, skills, memory, tool servers and keys are kept once for every agent. A chat can branch from any message. Next: Jeremy tries all of it in the real window, and then with live agents.

This list is prioritized for mission-critical readiness: secure-by-default behavior, multi-backend gateway support, and release hygiene.

## Order of Work (from docs/ETHOS.md)

Each stage is usable on its own. Finish one before starting the next.

0. [x] **Safe and truthful.** What an agent sends cannot use DRAM's powers, and the interface says what really happened.
   - [x] Links, drawings and canvas pages from a reply run nothing in DRAM's page, and the main process answers only that page (`markdown.ts`, `ipc-sender.ts`).
   - [x] Every answer an agent offers is shown in its own words, and the pressed one goes back (`acp-permission.ts`, `dialog-choice.ts`). Forms that agents send are still to do.
   - [x] Each chat waits, fails and stops on its own, and a long silence never ends a turn (`turns.ts`). Opening another chat keeps its messages.
1. [x] **Any agent.** One ACP (Agent Client Protocol) adapter, `acp-backend.ts`, replaces the Ollama and NDJSON drafts.
   - [x] Map ACP session updates (text, tool calls, plan, usage) and permission requests to DRAM's chat events.
   - [x] Prove it with Hermes first. On 01/01/2027 one prompt streamed into the DRAM window, with token counts, and quitting left no process behind.
   - [x] Test with a live agent (Hermes, 01/01/2027): a file edit denied and allowed on screen, a reply stopped part way, a chat reopened after a restart, and token counts equal to the agent's own log.
   - [x] Count cached input in the token figures. Agents report it in different ways, so `readUsage` in `acp-translate.ts` works it out from the total.
   - [x] Keep the stop button in view while a reply streams, keep a message sent while the chat's history loads (`chat-history.ts`), and do not show a reply twice when the agent sends it again with notes (`withoutRepeat` in `acp-translate.ts`).
   - [x] Find and start `.cmd` programs on Windows, which most npm agents use (`acp-process.ts`). A path or argument with `"`, `%`, `!` or a line break is refused, because cmd.exe cannot quote it safely.
   - [x] List agents from the public ACP registry (46 on 01/01/2027) and say which are installed (`listAgentOffers` in `acp-registry.ts`). Every entry is checked as untrusted, and the last good list is used offline. The Agents window shows it (stage 2).
   - [x] Keep `http-rest-backend.ts` for plain model servers, which are not agents. It streams, stops, reports errors and token counts, and keeps the conversation in one file per chat (`chat-files.ts`), because the server forgets it.
   - [x] Try a real chat through it. On 01/01/2027 a reply, a stop, a restart and a follow-up worked in the DRAM window with a local Ollama model, and the app left no process of its own behind. Saved servers are registered at launch (`model-servers.ts`).
   - [x] Start the selected engine at launch, not always OpenClaw. Settings pages and the canvas use the selected engine too.
   - [x] An engine that fails before it starts no longer leaves its chat waiting (`engine-words.js`). The failure lands in its own chat, once, with its real reason, and is still there after a restart. The engine keeps its own model when the user chose none in DRAM (`engine-model.ts`), and stricter rules for commands in its config stay. DRAM says when WhatsApp is signed out, or when the local model server does not answer. The log has no phone numbers, is put aside at 2 MB, and holds the errors of the page (`log-file.ts`, `page-log.ts`).
   - [x] The window opens without waiting for the engine (`settings-lists.ts`, `start-fallbacks.ts`). Before, it waited 15 s at each start for a list of plugins that the engine needs 20 s to give. Settings says "Loading" until its lists are there, and a message sent too early stays in the message box, with a notice.
   - [x] The chat looks like a chat of today: what the user said is a soft box at the right, the agent's name stands above its reply, and lists, tables and quotes are drawn (`markdown-lines.ts`). Code has a copy button and says it is cut only when it is (`code-blocks.ts`). Saved chats no longer show `[object Object]` or what the engine wrote around the user's words (`openclaw-history.ts`). The connection box stays inside the window.
2. [ ] **An interface that asks, not assumes.** Backends report what they can do (sessions, plan, usage, channels, skills) and the interface follows.
   - [x] Check a folder before an agent opens it (`folder-check.ts`). The program starts in an empty folder of DRAM's own, and the user is asked about files that can run something. `folder-watch-list.ts` holds the list. It is a check, not a guarantee.
   - [x] Save chats, and give each one its own agent and folder (`src/main/chats/`, `chats.ts`, `chat-bar.ts`, `saved-chats.ts`). They survive a restart, a closed tab can be opened again, and an agent is stopped only when no open chat uses it. The agent and folder can change until the first answer.
   - [x] Saved chats keep their images (`image-files.ts`, `saved-images.ts`), and what each reply used (`ReplyUsage`). Each image is a file of its own, and is read only when its message is drawn. A model server still gets the earlier images after a restart. The list has a search (`chat-search.ts`): every word must be in what was said, in what the agent thought, planned or did, or in the title, agent or folder.
   - [x] Images go along at a hand-over (`brief-images.ts`, `handover-images.ts`): the newest ones of the messages in the text, 6 at most, and about 4 MB in all. The user sees each one, and can leave them out. An agent that says it reads no images gets none, and DRAM says so before the new chat opens.
   - [x] Settings, under Workspace, shows how much room the images of all chats take, and can delete them without the chats (`image-room.ts`, `chat-images.ts`).
   - [x] The user can leave out any image of a hand-over. DRAM says beside the images when the agent reads none, and when DRAM's own model may not read them.
   - [ ] Images are kept only from 01/2027 on.
   - [ ] Try a hand-over with images in the real window. So far only a fake agent has got them.
   - [ ] The first search after a start reads every saved chat, 8 at a time. 1,000 chats of 1 MB took about 1.5 seconds, so there is no index on disk. The search does not look at what a tool gave back, or at the lines of a change.
   - [x] Show what the agent says about itself (`acp-session-info.ts`, `session-info.ts`): its title names the tab, its model replaces DRAM's own, and the tooltip has the mode and the context used. `getCapabilities()` tells the interface what an engine can do, and what it leaves out stays hidden. Work that goes on after a turn is shown too (`acp-late-turn.ts`), except after a stop.
   - [x] The agent's own controls beside the message box: its options as menus (`agent-options.ts`, `option-rows.ts`), its commands after "/" (`command-menu.ts`, `commands.ts`) and how full its context is (`context-meter.ts`). What does not fit goes behind "More". A refused change puts the old value back and says why. A mode that says it does not ask is marked, and the chat says so when the agent changes its mode by itself (`session-options.ts`).
   - [x] The controls are there before the agent opens the chat, also after a restart (`agent-memory.ts`, `acp-chat-info.ts`). They show what the agent said last time, and nothing is started for it. What the user picks is set before the first message goes out. That message waits, with the reason in the chat, when the agent refuses a pick, or when it would act without asking although the user saw that it asks. Any other difference gets a remark.
   - [ ] The first chat ever with an agent has no controls before its first message, and neither has a chat that the agent kept itself until DRAM has opened it. A menu that depends on another option, such as the thinking levels of a model, is right only once the chat is open.
   - [ ] Try the controls before the first message in the real window. So far only a fake agent has used them.
   - [ ] Try the controls with a live agent. So far only a fake agent has used them. The mark for a mode that does not ask reads English words, because ACP has no field for it.
   - [x] Show an agent's notices under the message they follow (`notices.ts`, `acp-notice.ts`), and its summaries of older messages as a row in the reply that can be opened (`work-rows.ts`, `acp-record.ts`). Every kind of news is asked for in one place, `acp-capabilities.ts`, and only when it has a screen.
   - [x] Written plans have a row too. A press on a line number writes a note into the message box, as in Changes (`note-form.ts`, `plan-text.ts`). Each reply keeps the plan as it was then, and a plan that the agent took back says so.
   - [x] Subagents (`acp-subagents.ts`, `agent-row.ts`): each one has a row in the reply in which it began, under the one that started it, with what it was told, said and did. The chat counts as working for as long as one of them does, and their later changes to files are recorded as work after the turn. A permission request names the subagent and its folder (`acp-requests.ts`), and can come after the turn.
   - [ ] Try notices, summaries, written plans and subagents with a live agent, and on macOS and Linux. So far only a fake agent on Windows has used them, and few agents send them yet.
   - [ ] Work that goes on after a turn can be stopped only for a subagent whose agent allows it, with the Stop button in its row. There is no button for the rest. Only an agent that shows its subagents may ask for permission after a turn.
   - [ ] The rows are above or below the words of a reply, not between them. The drawer has the exact order.
   - [x] Notices are saved with the chat, with how often each one came. No other agent is told about them at a hand-over.
   - [ ] A subagent's model, options, context and cost are not shown, and its tools that run when DRAM closes show as not finished.
   - [x] Keep tool calls, file changes, thoughts and plans as typed records in each message (`src/shared/message-parts.ts`, used by main and the interface). They are saved with the chat, rebuilt when an agent replays one, and cut when they are very long. A button under each reply opens them in the drawer (`work-drawer.ts`).
   - [ ] An engine whose history has words only loses the record of a reply that had no words, or other words than DRAM showed (`chat-history.ts`).
   - [x] One list of tool servers (MCP) for every agent: `~/.dram/mcp.json` (`src/main/brain/`, `acp-opening.ts`, example in `README.md`). Each entry is shown and approved before its first use and after any change. `${secret:NAME}` is filled from encrypted storage when a chat opens. An open chat keeps its servers, and a mistake in the file keeps the last good list.
   - [x] Settings shows the list of tool servers and its secrets (`settings/tool-servers.ts`, `ipc/tools.ts`): open the file, take back an approval, and replace or delete a secret. The interface never gets a secret's value.
   - [x] A server is added, changed, turned off and removed in Settings too (`tool-server-file.ts`, `tool-server-dialog.ts`). DRAM writes it to the same file and leaves the rest of it alone. A key typed there is encrypted, and the file gets only its name. Saving approves nothing.
   - [x] A tool server can be tested in Settings (`tool-server-test.ts`). DRAM starts it, or calls its address, shows the names of its tools, and ends. It asks first when the server is not approved, and the test approves nothing.
   - [x] A server over SSE, the older way, can be tested too (`tool-server-sse.ts`). It may send messages only to its own address, because a key can go along.
   - [ ] Try the test with a real tool server, one from `npx` and one on the web.
   - [ ] Try the tool servers in Settings in the real window.
   - [x] Tried with a live agent and a real tool server on 01/01/2027, on Windows: DRAM asked before the first use of `mcp-server-time`, Hermes called its tool, and the answer was right.
   - [ ] Try the list with a web server and a saved secret, and on macOS and Linux.
   - [x] Read ACP's new token counts (`acp-usage.ts`). `token_usage` updates win over the old `usage` field, and the two are never added together. The agent's running total is shown only as the chat's own total, because ACP says not to subtract it to get one turn. What an agent does not report is shown as not reported, not as zero.
   - [ ] The old `usage` field means the whole chat for some agents and one turn for others, and ACP does not say which. An added agent that sends only that field shows no count for a turn.
   - [x] One state for each open chat: waits for an answer, failed, finished and not seen, working, idle (`chat-status.ts`, `chat-watch.ts`). It is a mark on the tab, and it sorts the list beside the chat (`chat-list.ts`), which folds away. The chat button counts the chats that need the user. Tabs keep the user's own order.
   - [x] A question is a card above the message box of the chat that asked (`question-card.ts`, `questions.ts`). Other chats go on, and can be answered in any order (`keyed-queue.ts`).
   - [x] A system notification when a chat asks, fails or finishes while the user cannot see it (`notify.ts`). A press opens the chat. It holds the chat's name and no words of the agent. Sound is a setting, and silent at first.
   - [x] Open a chat that an agent keeps itself, such as one from its own terminal, when the agent supports `session/list` (`acp-session-list.ts`, `agent-chats.ts`). Only chats in the folder of the present chat are shown.
   - [x] The list of chats can be made wider or narrower: drag its border, or use the arrow keys on it. A double-click resets it, and DRAM keeps the width (`chat-list-width.ts`).
   - [x] Voice works with any agent, because DRAM turns speech into words itself (`speech.ts`). When no words come out, it says why. Tried in the real window with a spoken file on Windows.
   - [x] Voice is fast: one local speech model stays loaded (`speech-worker.ts`, `.py`), and `voice-listener.ts` starts on the words at 0.3 s of quiet and sends them at 0.6 s. Words show while the user speaks. In the real window with a spoken file: 0.4 to 0.6 s from the last sound to the message, and 5.3 to 5.6 s before.
   - [x] Replies are read aloud with any agent. DRAM asks OpenAI or ElevenLabs itself, or uses the voice of this computer, and says why when the chosen voice cannot speak. Not tried with a real service key.
   - [x] Voice was tried with a real microphone on 01/01/2027. The speed and the 0.6 s pause stay as they are.
   - [x] Ten natural voices of DRAM's own, with any agent and without a key (`src/main/local-voice/`). Settings gets them on request: 145 MB, each file checked. They run in a process of their own. The next sentence is made while one plays, so there is no gap between them. Tried on Windows in the real window and in a packaged DRAM, where the local speech model works too. On 01/01/2027 the user got them from the internet in the installed DRAM, and heard them.
   - [ ] Microsoft Edge voices: Microsoft refused a request from this computer on 01/01/2027. They still go through the engine, and they are the default. Make DRAM's own voices the default once they have been used for a while.
   - [ ] Try DRAM's own voices on macOS and Linux. They read a text in Latin letters in the user's own language, and cannot read Chinese.
   - [x] The user can talk over a spoken reply (`talk-over.ts`). DRAM listens while it speaks, and knows what is left of its own voice by the words. The voice stops after two new words, or at the end of a shorter sentence, and the rest of that reply is not read. The agent goes on with its work, and gets the new words as a message.
   - [x] Tried talking over a reply with real speakers and a microphone on 01/01/2027, on Windows. Jeremy says that it worked.
   - [ ] Try talking over a reply on macOS and Linux. It does not work with the voice of this computer, because the system cannot take that one out of the microphone. Without a fast way to words, the voice stops only after the user's sentence. An answer given during a reply, with words of that reply only, counts as an echo.
   - [x] "Finished and not seen" is saved with the chat (`isUnseen`), so a chat is still under "Finished" after a restart until the user looks at it.
   - [ ] A second chat that needs the same folder check or the same tool server waits for the first answer, and shows as working until then.
   - [ ] Try the chat list, the notifications and the agent's own chats with a live agent, and on macOS and Linux. So far only a fake agent on Windows has used them. Check that the portable build shows notifications.
   - [x] See what a turn changed, and undo it, with any agent that works in a folder (`src/main/checkpoints/`, `changes-panel.ts`). DRAM copies the folder before and after each turn into a git store of its own, so the project's own git is not touched, and changes made by commands are seen too. The button under a reply, and "Changes" above the chat, open the panel. One file or the whole turn can be undone, and put back. A file that changed after the turn is overwritten only when the user says so.
   - [x] A note on a changed line goes into the message box, with the file, the line and its text (`changes-lines.ts`). Nothing is sent by itself.
   - [x] Settings, Workspace: copies can be turned off or deleted. They are kept for 30 days, up to 1 GB for each folder. Without copies, the panel shows what the agent reported, and says why it cannot be undone.
   - [ ] DRAM makes no copies without git, of a whole drive or home folder, or of more than 20,000 files or 300 MB. Ignored files, installed packages, other git projects inside the folder and files over 20 MB are left out. So are linked folders on Windows. On Linux and macOS the link itself is copied, and not what is behind it.
   - [x] The first copy of a large folder holds the first message back, for 30 seconds at most. After one second the chat says that DRAM copies the folder first.
   - [x] A turn that is cut off because DRAM closes can be undone too (`open-turns.json` beside the copies). DRAM records it at the next start, tells the chat, and says that the user's own changes until then are in it.
   - [ ] Engines that do not tell DRAM their folder have no Changes button.
   - [x] Tried with a live Hermes on Windows (02/01/2027): it changed two lines after two questions, and "Undo this part" put one of them back.
   - [ ] Try undo on macOS and Linux.
   - [x] "Done when" check, run by DRAM and not by the agent (`src/main/checks/`, `check-row.ts`, `check-dialog.ts`). The user types a command, and DRAM runs it in the chat's folder after each turn that changes a file. A failure goes back to the agent as a normal message, 2 times at most unless the user picks another number up to 5. It sends nothing more after a stop, a question to the user, a turn that changed no file, or a change to a file that the user said must not change. It stays on for the chat until it is turned off.
   - [x] The user sets how long the command of a check may run, from 5 to 240 minutes (10 unless they pick another). The end of its output can be read while it runs.
   - [ ] An agent that asks before each edit gets one message from the check, and the user sends the next one with a button. Count an answer of "yes" as permission to go on, if that turns out to be a nuisance.
   - [x] The result of a check is still there after a restart (`check-results.ts`). One that DRAM cut off says so, and its failure can still be sent. DRAM sends nothing by itself after a restart.
   - [ ] Try the check with a live agent, and on macOS and Linux. So far only a fake agent on Windows has used it.
   - [x] Hand work over to a new chat in the same folder, with another agent or the same one (`src/main/handover/`, `handover-dialog.ts`). DRAM writes what the new agent is told from its own record, with no model: "Continue", "Fresh eyes" or "Review". It is about 16,000 tokens at most. The user reads and changes the text first, and sees a list of what was left out. Old messages are quoted, so an old slash command cannot run again.
   - [x] A review chat refuses every edit that its agent asks for, and asks the user about commands (`review-rules.ts`). When the folder changed all the same, the chat says so. "Use findings" puts the review in the message box of the first chat, and the user cuts it down and sends it.
   - [x] A chat can work in a separate copy of the project: a git worktree that DRAM makes in `~/.dram/copies`, from the last commit plus everything that is not committed yet (`src/main/worktrees/`). "Separate copy" above a new chat makes it. Without git, or without a commit, the button is hidden and the tooltip of the folder gives the reason. Hooks, filters that only the project sets, and downloads are off while DRAM works, so nothing in the project runs.
   - [x] "Bring back" shows each changed file, then puts the files in the project as changes that are not committed (`bring-back.ts`). If one of them changed in the project too, DRAM writes nothing and names it.
   - [x] DRAM deletes a copy only when it holds nothing that the project lacks, or after the user says yes to a list of what is lost. Settings, under Workspace, lists every copy.
   - [x] A review works in a separate copy unless the user unticks it, so an agent that does not ask first changes only the copy.
   - [ ] A separate copy is not a sandbox, and DRAM says so. The agent can still reach the user's own folder and the shared git history. Without git, or with the box unticked, a review can still change the project, and DRAM only says so afterwards.
   - [ ] A copy has no ignored files, such as installed packages, unless `.worktreeinclude` names them. Links in those folders are left out. Submodules and other git projects inside the project arrive empty.
   - [ ] A project with a sparse checkout, more than 20,000 files or more than 300 MB cannot have a copy. Files over 20 MB cannot be brought back, and files that only the project's own git settings change (LFS set with `--local`) stay as they are in git.
   - [ ] Bringing back cannot be undone in DRAM, commits stay in the copy, and ignored files that the agent made do not count as work. Copies are always on the drive of the home folder.
   - [x] Compare (`src/main/compare/`, `compare-dialog.ts`, `compare-heads.ts`, `panes.ts`, `pairs.ts`): one message goes to two agents, each in its own separate copy. Both copies start with the same content, and both or none are made. The two chats are beside each other, with one message box. "Send to both agents" can be turned off to write to one side. Each side asks its own questions, and is stopped on its own. "Keep this one" opens "Bring back", and then DRAM asks what to do with the other side. Nothing is deleted without a yes.
   - [x] Stop reaches the agent also just after a change to a chat of another agent. Before, the chat said that it had stopped, and the agent went on.
   - [ ] DRAM does not judge a comparison. It shows each side's time, tokens and changed files. The time is forgotten when DRAM quits, and it includes the wait for answers.
   - [ ] The agents and the folder of a comparison cannot change, and it has two sides only. Only an agent that works in a folder can take part. An image goes to both sides or to none.
   - [ ] Try Compare with live agents, and on macOS and Linux. So far only fake agents on Windows have used it.
   - [x] Teams (`src/main/teams/`, `team-plan.ts`, `team-panel.ts`, `team-plan-form.ts`, `team-dialog.ts`, docs/TEAMS.md): a lead splits a goal into tasks, the user changes and approves the plan, and the agents work at the same time. Each task is a normal chat in its own copy of the team's copy. DRAM joins finished work one task at a time, and two tasks that changed the same lines wait for the user. The project changes only with "Bring back".
   - [x] Go through whole teams in the real window with a fake agent (02/01/2027): plan, questions, a stuck task, a clash, Pause, Stop all, Try again, Count as done, a restart in the middle, review and "Bring back". What it showed is mended: the board answers questions and agents by itself (`team-card.ts`), the list of chats has one row for a team, a worker that ends is no news and a stuck one is, a clash offers only a new try, earlier tries stay within reach, the panel knows when the work is in the project, and "Tidy up" deletes the chats and copies of the tasks.
   - [x] DRAM makes no models up (02/01/2027): an engine that lists none shows none, and a saved model that is not in the list stays as it is (`selectModel`). The launch and Settings share one list of plugins for a minute, so the engine's program starts once. An engine with a config of its own gives no error in the log. A page that loads again is never an old one (`app-protocol.ts`).
   - [ ] Try a team with live agents. So far only fake agents on Windows have used it.
   - [x] An empty chat says who listens and where, and offers what works with that agent (`chat-start.ts`). Notices have real signs, stay long enough to read and can be closed (`dialog-toast.ts`). A reader who scrolled up is not moved by a reply, and a button goes back to the end (`end-button.ts`). Code is drawn as code while it is written, and only a page opens the canvas by itself.
   - [ ] Try separate copies with a live agent, and on macOS and Linux. So far only a fake agent on Windows has used them.
   - [x] One look for boxes, edges and scrollbars, also in a narrow window. The sizes are in `variables.css` (`--chat-gutter`, `--chat-width`, `--radius-control`). A reply carries its agent's name, and the end of a chat stays in view when something below it opens (`list-end.ts`). `test/css-rules.test.js` finds CSS variables that are not set, and scrollbars that the system would draw.
   - [x] On Windows, Settings and Usage have their title in the top row, beside the window's own buttons (`page-title-row.css`). Below 800 px there is no room, and the row stays empty.
   - [x] "Scheduled Tasks" in Settings was empty because only its page, and not its line in the menu, needed Advanced Mode. It reads the schedule each time it opens, and says when the agent shares none, has no tasks or cannot be read (`ipc/schedules.ts`). The switch turns a task on or off. Before, it ran the task, or did nothing.
   - [x] Scheduled Tasks was tried with a real OpenClaw on 01/01/2027, in the real window on Windows, with a test task and data of its own. The list was right, and turning the task on, off and on again reached OpenClaw each time. No other agent shares its tasks with DRAM yet.
   - [ ] An engine that keeps its own tools cannot review, because DRAM does not answer its requests.
   - [ ] The size of a hand-over is a guess from the number of letters, and images are only counted.
   - [x] The "Done when" check goes along to the new chat, unless the user unticks it. It does not go along to a review, or to an agent without a folder.
   - [ ] Try a hand-over and a review with live agents, and on macOS and Linux. So far only fake agents on Windows have used them.
   - [x] The first start is one page that prefers no agent (`first-start.ts`, [docs/FIRST-START.md](docs/FIRST-START.md)). It lists what is on this computer, downloads nothing and asks no server before the user presses a button. The old setup wizard, which installed OpenClaw without asking, is gone.
     - Chosen for Jeremy, he can change it: the page also took over from the steps for models, fallbacks, plugins, skills and voice, which are all in Settings. It no longer writes `SOUL.md` and other files into the folder that the user chooses, and it no longer copies an old Moltbot or Clawdbot config with its keys.
     - [x] `npm run dev:fresh` starts DRAM with an empty data folder. It used to delete `~/.openclaw`, uninstall OpenClaw and stop every Electron program.
     - [x] No agent starts before the user has chosen one, also after "Set up later" and a restart (`first-engine.ts`). A log showed the cause: the page asked the default engine for its models, skills and settings, which started OpenClaw and wrote in `~/.openclaw`, before the start at launch even ran. Now a new user has no engine, so such a request is refused, and DRAM stops no engine at the end that it did not start. Tried on 02/01/2027 in the real window on Windows, with home folders made for the test.
     - [x] Someone who already has settings keeps the start at launch. Chosen for Jeremy, he can change it: without a saved choice, that is still OpenClaw, as before.
     - [x] DRAM starts when Windows has no Documents folder (`working-folder.ts`). New chats then work in `DRAM` in the home folder.
     - [x] No part of OpenClaw's gateway token is in the log. Four lines showed its first 4 characters.
     - [ ] Try it by hand on a computer without any agent.
   - [ ] A stopped turn shows no token count. Neither does the first turn after a chat is reopened, unless the agent sends `token_usage`.
   - [x] Agents window, opened from the Agent button above a chat (`agents-window.ts`, `agent-details.ts`, `agent-library.ts`). It shows the agents DRAM has and if they are ready, sets the one for new chats, and adds or removes others.
   - [x] Test an agent before it is added (`acp-probe.ts`): start it, ask what it supports, stop it. No prompt is sent. Only an agent that has just passed can be added, and it is marked as not checked by DRAM.
   - [x] Download an agent only after its own yes (`acp-install.ts`), with the address, size and folder shown. A wrong checksum stops it. Packages from npm may run no scripts while they install.
   - [x] Tried with a second real agent on 01/01/2027: OpenCode 2.7.0 was downloaded, matched its checksum and passed the test on Windows, in a separate profile.
   - [x] A live reply from the second agent on 01/01/2027: OpenCode 2.7.0, with a local model (`gemma4` through Ollama), in the real window on Windows. The same prompt to OpenCode Go was refused, because the workspace has no Go subscription, and DRAM showed that reason. The old keys are still saved, so the first message of a chat can fail until the user picks a model. On 02/01/2027, in a made-up home, DRAM downloaded it again, checked the checksum, tested and added it, and it made a file with `gemma4`. Changes showed the file.
   - [x] When DRAM finds no command-line program for an agent, it says that a desktop app with the same name does not count. Before a test, it warns that the agent can upgrade chats it shares with another app (`agent-text.ts`).
   - [x] When an agent or a model server says why it failed, the chat shows that reason as it is (`failTurn`). Before, a word such as "authentication" in it became advice about DRAM's own settings.
   - [x] Sign in to an added agent from the Agents window: press its name, then "Sign in". The agent does it, mostly in the browser, and DRAM sees no password. An agent that wants a key or its own terminal still shows its instructions.
   - [ ] Try the sign-in with a live agent. So far only a fake agent has used it. An agent that came with DRAM has no such button yet, and one that was added before 02/01/2027 gets it after a new test.
   - [ ] DRAM does not install agents that need `uvx`, or downloads that have no checksum in the registry. The user installs those.
   - [ ] Try the npm route with a real agent, and the whole window on macOS and Linux. So far only a fake npm has been used.
   - [x] The Agents window says when an agent that DRAM downloaded has a newer version, with a button that leads to its download and test. The old version stays in use until then. DRAM looks only when the window opens, and says nothing about an agent that the user installed, because it cannot replace that one.
   - [x] Settings, under Models, adds, changes and removes a model server (`model-server-library.ts`, `settings/model-servers.ts`, `model-server-dialog.ts`). DRAM asks the server for its models first, and sends no prompt. The key is kept encrypted or not at all, never goes back to the interface, and is sent only to the address it was typed for.
   - [ ] Try a model server from Settings in the real window, one with a key too. A server must have the OpenAI paths under `/v1`, and a list of models.
   - [x] Show the registry's agents in the window, with the full command and path before anything runs. One found only by its program's name says so.
   - [x] Agents installed with pnpm 10 are found, and so are downloads that the user gave a shorter name than `tool-windows-x64.exe` (`acp-installed.ts`). The short name counts only when it is part of the agent's id.
   - [x] Agents installed with pnpm 11 and bun are found too (02/01/2027), in the folders that their public docs name.
   - [ ] Check that on a real install of pnpm 11 and of bun. Agents installed with yarn or volta show as not installed, because their docs do not say where the packages are.
   - [x] Settings pages that are about the engine itself, such as channels, devices, skills and the gateway, show only when the engine for new chats has them (`pages` in its capabilities, `engine-pages.ts`). A line in the menu says why some are hidden. The Daemon page is gone, because nothing used its switch. The box beside the status light names the agent.
   - [ ] Lower the limit in `scripts/check-agnostic.cjs` with every change. It is 56 now. Target: 0.
3. [ ] **Make it yours.** One registry for panels, commands, settings pages and themes, used by DRAM itself and by files in the user's folder.
   - [x] Themes first: one file of tokens, live preview, reload on save, contrast check, reset (`src/main/themes/`, `docs/THEMES.md`). DRAM's own look is a theme file that is read in the same way. A theme holds colours, font names and two sizes only, each checked. A file with a mistake, or with words that cannot be read, keeps the last good look, also after a restart. All fixed colours are out of the style sheets, and a test keeps them out.
     - [ ] Jeremy has not tried it in the real window yet.
     - [x] A theme has a size for all text and one for all corners (`sizes`). Each fixed size in the sheets is now multiplied by it, so DRAM's own look is the same as before, and a test keeps new fixed sizes out.
     - [ ] The code that Canvas shows is a page of its own and does not follow the sizes of a theme.
   - [x] Layout and shortcuts: `layout.json` and `shortcuts.json` in the user's `.dram` folder, each with a page in Settings (`src/main/yours/`, `docs/SHORTCUTS-AND-LAYOUT.md`). A mistake keeps the last good values, and a reset puts the file aside. The layout has the size of everything, the width of a chat, and which buttons show.
     - [x] The list of chats, its width and the width of a panel are in the layout too. Each is changed by dragging its edge (`width-handle.ts`). What was in DRAM's own settings is moved once (`move-chat-list.ts`).
     - [ ] Where the side bar stands cannot be changed, because the window's own buttons are on the other side on Windows.
   - [x] A command palette (`Ctrl+K`, `palette.ts`). Commands are registered by each part (`actions.ts`), and the shortcuts use the same list. A command is there only while it would work.
     - [x] Commands that the user writes, one file each in `.dram/commands` (`src/main/own-commands/`, `own-commands.ts`, `docs/COMMANDS.md`). One puts a text in the message box, runs commands that DRAM has, or both. It joins the same list, so the palette and the shortcuts find it.
     - [x] A command of the user's own starts no program and sends no message. Chosen for Jeremy on 02/01/2027, he can change it: a file from someone else could then run or send something before he has read it. A program that should run belongs in a tool server or in the check of a chat, and DRAM asks before both.
   - [x] Safe mode that starts without user files: a command, a button in Settings, or `--safe-mode`. The choice of theme is kept for the next normal start.
   - [x] Panels with declared and approved powers (`src/main/panels/`, `panel-place.ts`, `docs/PANELS.md`). Jeremy decided on 02/01/2027, with "Yes, ask for each": a new panel can show only its own content, with no access to files, keys, chats or the network. If it needs one of these, it must say so, and DRAM asks before it gets it. If its code changes, DRAM asks again.
     - A panel is a folder in `.dram/panels`. It loads again on save, has its own command, and is left out in safe mode. Settings, Panels makes one, shows what each may do, takes a yes back, and removes one to the bin.
     - Powers today: `save` (its own data), `read-chat`, `write-message` (the user still sends), and `network:` with one server. There is no power for files or keys. One for keys needs Jeremy's yes first.
     - Each panel is a `<webview>` with its own process and session, because a frame in DRAM's page lets WebRTC and name look-ups out. `test/panel-walls.test.js` tries the ways out in real Electron, and was seen to fail with each of four walls taken out in turn (WebRTC policy, proxy, name look-ups, navigation). It is skipped where there is no screen, such as on the Linux CI.
     - DRAM's own Changes and Canvas use the same list of panels (`side-panels.ts`). Not moved yet: the list of chats, Usage and Settings, which are not beside the chat, and the pages of Settings.
     - [x] The width of a panel can be changed, and a panel that was open is open again after a restart. `test/panel-walls.test.js` drags the edge and starts the page again in real Electron.
     - [x] Canvas has the same kind of edge, and DRAM keeps its width (`canvasWidth` in `layout.json`).
     - [ ] Changes and Canvas are closed after a restart. What is in Canvas is not saved.
   - [ ] Jeremy has not tried shortcuts, layout, the palette, safe mode and panels in the real window yet.
4. [ ] **One brain.** Set up skills, memory, rules, tools (MCP) and keys once, for every backend that supports them (`docs/ONE-BRAIN.md`). DRAM keeps one copy in `.dram` and gives it to the agent itself. It writes nothing in the folder of an agent without Jeremy's yes.
   - [x] Tools: one list of tool servers for every ACP agent (stage 2).
   - [x] Rules: one `.dram/AGENTS.md` for every agent (`src/main/brain/rules.ts`, `chat-brief.ts`). It goes to an ACP agent as `systemPrompt`, or below the first message when the agent does not take one, and to a model server with each message. Settings shows the file and who does not get it.
     - [ ] Try rules with a live agent, and in the real window. So far only a fake agent and a fake server got them.
     - [ ] OpenClaw keeps the rules of its own workspace. After a restart, an agent that got only a command so far does not get the rules any more.
   - [x] Skills: folders with a `SKILL.md` in `.dram/skills` and `.agents/skills` (`src/main/brain/skills.ts`, `skill-format.ts`). The agent gets the list with the rules, and reads a skill from its file when it needs it. Settings lists them, makes one, and turns each on or off. A link to another folder works, so nobody keeps two copies.
     - [ ] Try skills with a live agent, and in the real window. So far only a fake agent got the list.
     - [ ] An agent that works by DRAM's list asks before it reads a skill outside the folder of the chat. ACP's `additionalDirectories` would end that, but it also lets the agent change the skills, so DRAM does not use it.
   - [x] Memory: one `.dram/MEMORY.md` for every agent (`src/main/brain/memory.ts`), given in the same way as the rules. The user adds a line in Settings or with a command. An agent proposes one with a marked line at the end of its reply (`memory-line.ts`), and a button below the reply adds it (`memory-rows.ts`). That needs no tool server, so it works with a model server too.
     - [ ] Try memory with a live agent, and in the real window. So far only a fake agent got it, and nobody knows yet how often a real one proposes something.
     - [ ] There is one memory for everything. A project has none of its own, besides its `AGENTS.md`.
   - [x] One page in Settings, "One brain", for rules, skills, memory and tools (`settings/tabs/brain.ts`). It takes the place of the old Memory page, which edited the files of one engine. Those files are in the folder for new chats, and Settings, Workspace opens it. The button, `Ctrl+3` and the names in `layout.json` and `shortcuts.json` stay the same.
     - [ ] An engine's own index of memories is still a page of its own ("Memory DB"), and shows only for an engine that has one.
   - [x] Keys (`agent-keys.ts`, `ipc/keys.ts`, `settings/keys.ts`, `hide-in.ts`, `docs/ONE-BRAIN.md`). DRAM keeps each key once, encrypted, in the same place as the secrets of tool servers. An agent gets one only as a variable of its program, after a yes for that key, that agent and that variable. Settings never gets a value, and DRAM takes a given key out of what the agent says before it reaches the chat, a log or the interface.
     - Chosen for Jeremy, he can change it: the variable's name must say that it holds a key, so nobody can set `PATH` this way. An agent that runs gets a change when it starts again, and DRAM asks before that. Deleting a key or removing an agent takes the yes away.
     - The interface can no longer write what the user said yes to (keys, tool servers, folders, added agents, panels) through the general storage call.
     - [ ] A model server and OpenClaw keep their own keys. A test of an agent before it is added gets no keys.
     - [ ] An agent can still change a key before it says it, for example turn it around, and DRAM cannot see that. A key shorter than 6 characters is not taken out.
     - [ ] Not tried with a real key or a live agent, which needs Jeremy.
5. [ ] **The highlights.** Hand over a conversation between agents (works, stage 2), compare two agents (works, stage 2), session tree (works), one review view (works), comment on canvas (works), skills suggested from finished work (works).
   - [x] Session tree (`src/main/handover/chat-tree.ts`, `tree-panel.ts`, `branches.ts`, `branch-dialog.ts`, `docs/BRANCHES.md`). "Branch" under any message opens a new chat that knows what was said up to there, with any agent. The tree beside the chat shows every chat that came from another one, under the turn where it began, and a press goes to that message. DRAM tells the agent from its own record, so no agent needs to support it.
     - Chosen for Jeremy, he can change it: a branch is a new chat and not a hidden part of the same one, and the user reads what the agent is told before it goes out. The files do not go back, and the dialog says so. A review has no branches.
     - [ ] Jeremy has not tried it in the real window yet, and no live agent has got a branch.
     - [ ] A comparison is not in the tree, because its two chats did not come from another one. A chat cleared after a branch moves that branch to its end.
   - [x] One review view, the Changes panel, for every agent that works in a folder (`changes-turn.ts`, `turn-review.ts`, `parts.ts`). "All turns of this chat" shows them as one change. One part of a file can be undone and put back, while the rest stays, also the user's own lines. "Looked at" folds a file and counts, until a next turn changes it. An agent's questions about single edits are still asked in the chat.
     - [ ] Jeremy has not tried it in the real window yet, and no live agent has used it.
     - [ ] The view does not follow the agent while it works. It shows a turn when the turn ends.
     - [ ] A part cannot be undone when a line in it or right beside it changed later, in a new or deleted file, or in a change that is too long to show. The whole file can.
   - [x] Comment on the canvas (`canvas-notes.ts`, `canvas-picker.ts`, `canvas-spot.ts`). The user presses Comment, points at a place on a page or at a line of code, with the mouse or the arrow keys, and writes a note. It goes into the message box with the place and its words, as a note on a changed line does.
     - [ ] Jeremy has not tried it in the real window yet.
     - [ ] It works for what DRAM shows itself, not for a page from an engine's own web server. The agent gets the words and the path of the place, not a picture of it. A place inside a frame or a shadow root of the page counts as the element around it.
   - [x] Skills suggested from finished work (`src/shared/reply-proposals.ts`, `skill-rows.ts`). An agent ends its reply with a code block that holds a whole `SKILL.md`. The user reads all of it below the reply, and a button saves it in `.dram/skills`, never over another skill. A command asks for one. Settings turns the proposals off.
     - [ ] Try it with a live agent, and in the real window. So far only a test wrote a proposal, and nobody knows yet how often a real agent proposes one.
     - [ ] An agent cannot propose a change to a skill that is there. The user opens the file.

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
- [x] No fixed port outside the adapter: the engine says where its web server is, and the page limits, the canvas and the links follow (`engine-pages.ts`). An engine without one opens nothing. The address and token fields in Settings are gone, because nothing used them.
- [x] `gateway:patchConfig` is right as it is: `config.patch` of that engine takes the change as text.
- [x] One `getSetting()` for the interface (`setting-at.ts`).

## P0 - Security and Safety (Blockers)

- [x] Move to a supported Electron version: 45 (01/01/2027), from 35. Files that were encrypted with 35 open with 45.
- [ ] Move to Electron 46 or later before **27/04/2027**, when support for 45 ends. Check the dates every quarter at <https://releases.electronjs.org/schedule>.
  - [x] `secure-storage.ts` uses the async `safeStorage` methods. A test with the real encryption of this computer opens a file of an older DRAM, and an older DRAM opened a new one by hand on Windows (02/01/2027).
  - [ ] `electron-builder` 25 still builds the Windows installers with Electron 45. Version 26 is current.
- [ ] Try the macOS and Linux installers with Electron 45. Only the Windows ones have been built. Electron 45 needs macOS 13 or later.
- [x] Outbound payload caps: each file, the whole message, and a clear refusal before anything is sent.
- [x] One attachment policy for each model (`getActiveModelUploadPolicy` in `model-capabilities.ts`): size, count and kind, with defaults when the model does not say. Newer OpenAI models now get images too. An agent that speaks ACP says it itself.
- [x] Saved keys (02/01/2027, `test/saved-keys.test.js`):
  - [x] The interface never gets one, also not the older model keys and the channel tokens. It gets a mark that says "saved", and DRAM refuses to save that mark over the key. An empty field asks before it removes a key.
  - [x] Without encryption a key is not saved. Before, it was written as plain text. Such a key is encrypted at the next start.
  - [x] On Linux without a keyring no key is saved (`canKeepKeys` in `secure-storage.ts`). Electron says that it can encrypt there, but its password is public. CI shows that the password opens what Electron makes.
  - [x] One write at a time, in one step, and a file that cannot be read is put aside. Before, the next save destroyed every key in it.
  - [x] A test that no key reaches the saved config of an engine (`desktop-security.test.js`).
  - [ ] The engine that keeps its own config still gets the older model keys in its own file, as before.
- [x] Network exposure: DRAM opens no port for other computers. Settings, under Engine, says when the config of the engine lets them in.
  - [x] DRAM writes only its own address in `allowedOrigins` of that engine's config, also in place of the `*` that it wrote before (`gateway-origin.js`, 02/01/2027, with Jeremy's yes). A list of the user's own stays, and so does `*` on a gateway that other computers can reach. Tried with the running engine 2026.2.19 in a made-up home: DRAM connects, and a page from another site is refused.
  - [ ] Try it with a newer version of that engine.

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
  
- [x] The page limits follow the engines that DRAM has (`engine-pages.ts`).
- [x] ~~`getConfig()` on `GatewayEngine`.~~ `getConfigIo()` does it, for an engine whose config DRAM writes.
- [x] Remove `engine/runtime.ts`. The bridge now asks the active engine whether it is installed.
- [x] Background start and quit in `src/main/index.ts` use the selected engine.
- [x] Installing, repairing and backing up go through the engine (`getInstall()`, `ipc/engine-install.ts`), and the interface names none. `check:agnostic` is at 1, which is a program name in the list of what each skill needs.
- [x] Remove OpenClaw install flow from `ui-loader.ts` onboarding — replace with backend selection step.

### UI - Engine settings

The Agents window (stage 2) is the engine picker. There are no hand-made forms per backend: the window and the options that each agent sends replace them (ETHOS rule 2).

- [x] The Gateway tab is called "Engine", and takes its name, version and backups from the active engine. It is hidden for an engine that has nothing there.
- [x] ~~"Connection Quality" (latency, last ping).~~ Dropped: agents run on this computer, so there is no line to measure. The status of each chat says what it waits for.

## P1 - Reliability and UX

- [x] The window opens at 1480 by 811 the first time, and after that where the user left it, maximised or not (`window-place.ts`, 02/01/2027). A window on a screen that is gone comes back to the first screen.
- [x] Attachments: a large image is made smaller in steps until it fits, and DRAM says the old and the new size, or why it left a file out.
- [x] Reconnect behavior of the engine with its own gateway: when the running engine restarted itself, DRAM was connected again a few seconds later (02/01/2027). A chat keeps its messages and its state, and a message that is too large is refused before it is sent, so it is not tried again.
- [ ] Update channel hardening:
  - [x] ~~Add GitHub release/version listener to detect new app versions.~~
  - [x] ~~Enable auto-update check on app launch (with safe defaults + user control).~~
  - [ ] Go back to an older version from Settings. It waits for a second public release, because there is nothing to go back to yet. Until then, run the older setup program: an older DRAM opens the saved keys of this one.
- [x] ~~A/B testing harness and telemetry for plugins and skills.~~ Dropped: DRAM collects nothing about its user, and two agents can already answer the same message side by side.
- [x] A reply with a code block keeps all its words (02/01/2027). Until then DRAM showed and saved only the longest block, so the rest of the answer was gone, and a skill that an agent proposed could not be read. Chats that were cut get their words back when DRAM has the record of the work (`chat-files.ts`).
- [ ] An agent can repeat its whole answer at the end of a turn, with its thoughts in a code block, when the user's own settings of that agent show its reasoning. DRAM then shows the answer twice, because ACP does not say that the second one replaces the first.
- [ ] A code block that starts with four marks, in a message of the user, shows one mark too many at its end.
- [x] The list of models is kept for each engine, and a short built-in list is never kept (`models.ts`).

## P1 - Quality Gates

- [x] All tests, lint with no warnings, typecheck, file sizes and the agnostic interface pass on this computer and in CI on Linux (02/01/2027), and CI requires them. One run reports every test file that fails.
  - [x] On Linux, 856 tests pass, with a virtual screen for the ones that open a window and Electron's sandbox on: panels and their walls, the first start, agents and how they are added, chats, copies and undo, separate copies, tool servers, keys, skills, memory and themes. They use fake agents and a fake npm.
  - [ ] On Linux, 9 tests do not run: 7 are only about Windows, and 2 need an engine that comes with DRAM. CI has no keyring, so keeping a key with a real one has not been tried there. Nothing has run on macOS.
- [x] `npm run check:pretag` runs every check before a tag, and `docs/release.md` says what to do when a release fails.
- [x] ~~Installer coverage:~~
  - [x] ~~Build and verify installer artifacts for each supported OS release:~~
    - [x] ~~Windows installer/portable~~
    - [x] Setup over an older DRAM on Windows (01/01/2027, 0.1.10 to 0.1.11, for all users): one DRAM is left, and the settings, chats and added agents are the same as before.
    - [x] ~~Linux AppImage + deb~~
    - [x] ~~macOS dmg + zip~~

## P2 - Architecture / Refactor

- [x] ~~LOC policy compliance (warn >500, fail >700):~~
  - [x] ~~Refactor oversized modules to pass `npm run check:loc`.~~
  - [x] ~~Keep all source files below warn threshold.~~
- [x] `check:loc` covers `resources/`. The four old files there have a limit of their own, which may only go down.
  - [ ] Split them: `canvas.impl.js`, `core.impl.js`, `socket.impl.js` and `usage-data.impl.js`.
- [x] One way to find the provider of a model from its name (`src/shared/model-id.ts`), in place of four.

## P2 - TypeScript Migration Program

- [x] ~~Execute migration plan in `docs/typescript-migration-plan.md`.~~
- [x] Phases 0 to 4: everything in `src` is TypeScript, except the preload file, and CI requires the typecheck.
- [ ] Move the four old files of `resources/` to TypeScript while splitting them.
- [ ] Check the shape of what the interface sends at every call, not only at the ones that touch files, programs and settings.
- [ ] Turn on `strict`, one folder at a time. Today it covers the shared types.

## P2 - Documentation

- [x] `README.md` and `docs/architecture.md` describe all engines and the security model.
- [x] `docs/BACKENDS.md`: each engine, what it needs, where its settings are, and how to add one.
- [x] `docs/release.md` is the release checklist.

## Before a release

- [x] Push `dev` and let CI pass (02/01/2027).
- [ ] Mark the pull request from `dev` to `main` as ready and merge it. Each needs a yes from Jeremy.
- [ ] Tag a pre-release after that.
