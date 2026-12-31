# Lantern smoke test

Run against the built `Lantern.app` (launched from Finder, not a terminal, so PATH handling is exercised). Use a scratch git repo.

1. Launch: the app finds `claude` without a setup screen.
2. Open folder: the model name appears in the toolbar.
3. Ask: "Create notes.md with three bullet points." A Write card shows a green diff and `notes.md` shows in Changes.
4. Ask: "Change the second bullet." The Edit card shows red/green lines. Clicking `notes.md` in Changes shows a Monaco diff against the empty original (the file was created in this chat).
5. Permissions Ask: "Run `python3 -c 'print(7)'`." An Allow/Deny card appears. Deny: Claude reports it was denied. Repeat and Allow: the output `7` is visible when you expand the Bash card.
6. While an Allow/Deny card is pending, switch Permissions to Auto: the card shows Denied, the chat restarts, and the conversation continues (ask "what did I ask you before?").
7. Permissions Auto: "Run `ls`." No prompt appears.
8. Stop: ask for a long task, press Stop. The turn ends and the input unlocks. If a "Session ended" banner shows up, the app restarts the chat by itself.
9. Crash recovery: in a terminal, `pkill -f "claude -p --input-format stream-json"`. A "Claude stopped unexpectedly" banner appears; Restart chat resumes and remembers earlier messages.
10. Subagent: "Use a subagent to list the files here." A Task card appears; expanding it shows the nested steps.
11. Huge output: "Run `seq 1 100000`." The card output ends with `…` and the UI stays responsive.
12. Before the first message: the input is enabled right after opening a folder, and switching Permissions (Ask/Auto) and Workflow (Chat/Step by step/Team) right after opening works.
13. Press Stop mid-turn while an Allow/Deny card is pending. The card shows Denied, and the next prompt still works.

Teams (use a scratch git repo with at least one commit):

- Start a team (New ▾ ▸ Team in the sidebar, ⇧⌘N, or the Start a team card on an empty chat) asks nothing: the team's Lead starts on the project's last Permissions. The canvas shows one agent, the Lead, with Permissions and Workflow (Team) chips on its title bar, and a "Subagents: On the canvas" control. Choosing Team under Workflow in an ordinary chat does the same, on that conversation.
- Switch Permissions on the Lead's title bar: the Lead restarts and its agents (on their own title bars) follow, lowered to Ask if the Lead is on Ask. Switch Subagents to Inline: the Lead's built-in Agent tool now runs inline, with no card.
- Ask it: "Add a file a.txt in one agent and b.txt in another, each on its own branch." Two agents appear, tethered, each in a worktree under Lantern's app data (`~/Library/Application Support/…/worktrees`), each on a `lantern/…` branch. The Lead's chat names each agent it started.
- An agent that needs permission (on Ask) pulses amber, the pill says "1 agent needs you", and the prompt is in that agent's own window. Answering it there lets the worker carry on.
- Type to an agent directly. It answers; the Lead's next note mentions that you messaged it.
- When an agent finishes, the Lead gets a note and replies without you typing. When it asks to merge, a card appears in the conversation, scrolls with it, and nothing stays over the chat. Merge puts the branch into the main checkout (check `git log`); a dirty main checkout says so and offers Try again; Later folds the card to a line. Write to a thread whose card is open: the card goes. Merge a branch with git in a terminal and come back to Lantern: its card turns into "Merged". Quit with a card open: it is back in the same place, and merges.
- Quit and reopen Lantern, then Restore all: the Lead and its agents come back as a team, with the tethers and the canvas, and the Lead can message them again.
- Pan, zoom and drag stay smooth with four agents streaming at once. Zoomed out, agents are cards and a click zooms in.
Sidebar:

- The left sidebar has a group per project that has a chat open (nothing else: no other recent folders, no past chats). Each header has a chevron, the project's name and (for the project on screen) the branch. Open chats are rows with a dot for how they are (a clay ring while working, a clay dot when they need you, a green dot when they finished while you were elsewhere), the title, and a line with the status and its time ("Working · 2m", "Done · 1h"); the chats are ordered by recent activity (the ones working now first, then the newest), and a chat that needs you keeps its place with its dot. Fold a project that has a waiting chat: its header shows a clay count.
- Click an open chat (switches), a team (opens its canvas) and one of its agents (focuses it). Agents are listed under their team only.
- Every row has a × on hover or focus. A done chat (or a draft) closes at once, the one on screen too (the next chat, or the start screen, is shown). A working or waiting chat asks "Stop and close?" inline under it: Cancel and Esc leave it, Stop and close ends it. An agent with uncommitted or unmerged work asks before deleting it (the same as the canvas's Clean up and close); one with nothing to lose closes at once. A team's × asks "Close the team and its N agents?" and lists what would be lost. A project's ⋯ ▸ Close finished chats closes the done chats of that project only (not working ones, drafts or teams) and says how many. In the collapsed bar, right click a square for Close chat, and hover it for a small × on its corner.
- Hover a project: **+** starts a chat there, **⋯** has New team, Close finished chats, Bring old chats here…, Reveal in Finder (Finder opens on the folder), Move up, Move down and Remove from recents (it goes; opening the folder again brings it back). Drag a header to reorder; ⌥⌘↑/↓ on a focused header moves it.
- The **History** button (clock icon, tooltip History; under New when open, in the bar's column when collapsed) and ⌘K open History: past chats of ALL projects grouped by project (pinned first, then newest), with a search box and a project chip. ↑/↓ move through the chats, Return resumes one in its own project, Esc closes. Each project's header has a + (new chat there). Open chats aren't listed. With no project open it still works.
- **New ▾** has Chat (⌘N), Team (⇧⌘N) and Review a PR…. The title bar has no History clock, no New buttons and no "waiting" count.
- The panel button at the top left of the sidebar (View ▸ Collapse sidebar) collapses it: a 56px column with a pill per open chat and team (not per project) under each project's hairline and first three letters. Click: it switches (a team opens its canvas). **+** at the top starts a chat; with many chats the column scrolls with a thin scrollbar. The button at the top of the column (View ▸ Expand sidebar) pins it open again; the clock under + opens History.
- Rest the pointer on the collapsed column: the whole sidebar opens over the chat (the squares stay where they are), and closes when the pointer leaves it, on Esc, or when a chat is picked in it (it stays collapsed); its pin button keeps it open.
- The sidebar is a rounded card at the window's left, with the traffic lights and the sidebar button in its top row; drag the window by that row. The button, or ⌃⌘S (View ▸ Hide sidebar), slides it out of the window: nothing of it is left, the button stays in the same place on the title bar (badged with how many chats need you), and the menu says Show sidebar. Press either again to bring it back. In full screen the button moves to where the traffic lights were. Rest the pointer on the button while it is hidden (the window's left edge does nothing): the same card slides in over the chat, whole, and away when the pointer leaves it or on Esc; moved back in while it goes, it turns round. A click on a chat goes there and the card slides away; folding a project keeps it. The button, pressed during a peek, keeps it: the card stands still and the chat moves aside. The button is a bare icon, filled only under the pointer, and stands level with the traffic lights, the app's name and the title bar. Drag the card's right edge to resize it; quit and reopen: the width and whether it was hidden are as left.
- With many projects, the first launch doesn't stall: a project's past chats are read only once it is expanded.

Starting work:

- An empty chat, in every Workflow, shows the start screen: the box, and cards for Build, Review a PR, Debug, Design and Start a team. Build, Debug and Design pick Step by step in that flavour (Build and Debug offer Explain as you go); Start a team makes the chat a Lead.
- Review a PR lists the repository's open pull requests (`gh pr list`); choosing one starts a Step by step Review on it. With `gh` missing or logged out, the list says so and a PR number can still be typed.
- The Work menu in the menu bar has the same five entries (Start a Team is ⇧⌘N), and so does the command palette.

14. With the app launched from Finder, a hook or MCP server that needs Homebrew or Node works.
15. Memory: Activity Monitor shows the Lantern process (plus its WebContent process) well under Electron-class usage (roughly 150+ MB); note the numbers here.
