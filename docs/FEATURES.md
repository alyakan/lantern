# What Lantern does

Lantern is a Mac app for the `claude` CLI you already use. This page walks through it area by area. The screenshots are Lantern's own screens showing demo data (a project called `acme-api`); the macOS menu bar isn't in them, so where something lives there, the text says so.

- [Getting started](#getting-started)
- [Permissions and Workflow](#permissions-and-workflow)
- [A chat](#a-chat)
- [Step by step](#step-by-step)
- [Teams](#teams)
- [The sidebar and History](#the-sidebar-and-history)
- [The side panel](#the-side-panel)
- [Settings](#settings)
- [Keyboard shortcuts and the command palette](#keyboard-shortcuts-and-the-command-palette)

## Getting started

The first time (and whenever no folder is open) Lantern shows one **Open folder…** button, your recent projects as cards (name, where it is, when you last used it; a click opens it), and a line saying Claude Code is installed and signed in. If `claude` isn't signed in, the line says so, with the fix (run `claude` in a terminal and type `/login`) and **Check again**; if Lantern can't find `claude` at all, it says that and how to install it. The side panel isn't there until a folder is open.

Open a folder (⌘O, or **Projects ▸ Open folder…** in the sidebar) and you land on the start screen. It shows the box, for saying what you're after in your own words, and five cards:

![The start screen: the message box and cards for Build, Review a PR, Debug, Design and Start a team](images/start-screen.png)

- **Build**: plan and build something one small step at a time.
- **Review a PR**: lists the repository's open pull requests (from `gh pr list`) and starts a review of the one you pick. If `gh` isn't installed or logged in, it says so, and you can still type a PR number.
- **Debug**: find the cause of a bug from evidence before anything is fixed.
- **Design**: map how a feature, a fix or a PR fits together, before or without any code.
- **Start a team**: a Lead that splits the work between agents.

Build, Debug and Design start a [Step by step](#step-by-step) chat in that flavour, and Start a team starts a [Team](#teams). You can also ignore the cards and just type.

The same five are in the **Work** menu of the macOS menu bar (Start a Team is ⇧⌘N) and in the [command palette](#keyboard-shortcuts-and-the-command-palette).

## Permissions and Workflow

Every chat has two settings, as chips under the box.

**Permissions** says who reviews an agent's requests to act outside its normal limits:

- **Ask**: edits inside the workspace apply as the agent makes them; actions requiring approval stop and ask you with Allow or Deny.
- **Auto**: On Claude Code, its classifier approves routine actions and stops risky ones. On Codex, a separate auto-review agent reviews sandbox approval requests and gives a reason when it denies one. Codex keeps the same workspace sandbox and `on-request` approval policy in Ask and Auto.

![The Permissions menu: Ask and Auto](images/permissions-menu.png)

**Workflow** says how the chat runs:

- **Chat**: a plain conversation.
- **Step by step**: one page at a time, which you approve or change.
- **Team**: this chat becomes the Lead of a team of agents.

![The Workflow menu: Chat, Step by step and Team](images/workflow-menu.png)

Permissions mean the same in every Workflow. Each project remembers its last Permissions and Workflow for its next chat, and you can switch in the middle of a chat (Claude is told with your next message). **How the modes work…**, at the bottom of either menu, explains each one, what Claude does in it and what you do:

![The modes guide, open on Chat](images/modes-guide.png)

## A chat

Every tool call is a card, folded into a one-line summary ("Read 2 files, searched 1 time, ran 3 commands") that you can open. Edits and new files show as diffs, inline or in the side panel, and a turn's test runs are one line too ("3 test runs · 1 failed") that opens to a line for each run, which opens the Tests tab.

![A finished turn: tool calls, the files changed as an inline diff, and the same file in the Changes tab](images/chat-cards.png)

When Claude wants to do something Permissions don't allow, a permission card takes the message box's place, as Claude's questions do: it says what Claude wants to run, shows the command and Claude's own line on what it does, and offers **Allow** (⌘⏎; a plain Enter never allows, in case you were still typing where the message box was), **Always allow** (for this command, folder or chat; named after the rule most would pick, like "Always allow git diff"), **Reply instead** (denies with your words, so Claude reads what to do instead) and **Deny** (Esc). The chat shows a line pointing down to it, and the message box comes back once it is answered. A plan, a reproduction, a named approval and another agent's request stay in the chat as cards.

![A permission card asking to run npm test](images/chat-permission.png)

Before an action that is hard to undo or reaches outside the project (merging a pull request, pushing a tag or a branch, publishing a release, deleting something outside its own worktree), Claude asks with an **Approval needed** card in any chat, Ask or Auto: the action, a few lines on what it does and what was checked, an optional note box, and **Approve** or **Decline**. The text is Claude's own and is shown exactly as written, as plain text. Your answer and note go straight back to Claude, and the chat keeps a line: "You approved: Merge PR #144". An approval covers that one action only: nothing is saved, there is no "always allow", and Lantern itself runs nothing (Claude does the action after a yes). If the card can't be shown, or the chat is closed or stopped, it counts as a decline.

Under the box:

- **The Model chip** names the model the chat runs on, and the preset after it when one is on, like "Sonnet 5.5 · Balanced". Its one menu lists the models first, then the thinking effort, then **Presets**: a model for each role, the main one, the advisor Claude asks at decision points and the subagents. They are Standard (no preset: the model and effort above), Balanced (Sonnet, with an Opus advisor and Haiku subagents), Thrifty, Max, or your own, and **Edit presets…** opens Settings → Models. Picking a model or effort on a preset makes the chat **Custom**, and the chip says so. With more than one provider, the **provider chip** before it says which agent runs the chat (Claude, Codex or an endpoint), and the Model chip lists that provider's models.
- **Permissions and Workflow** chips, as above.

![The Models menu](images/models-menu.png)

In the box:

- Type `/` for skills, commands and MCP prompts, and `@` to point Claude at a file.
- Start a message with `!` and the box becomes a terminal: `!git status` runs in the chat's folder and Claude sees the output with your next message (the hint under the box says so, and that backspace leaves the terminal). Long-running commands (a dev server) keep going until you stop them, and a prompt such as a password is answered in place.
- Pasting more than a few lines shows `[Pasted text #1 · 120 lines]`; the whole text is still sent.
- Dropping files anywhere on the window puts their paths in the box, at the cursor, as dropping them into a terminal does (a path with spaces in quotes). Claude reads them, images and PDFs included.
- Pasting a picture (a screenshot, say) shows `[Image #1]` and sends the picture to Claude with the message, as in a terminal, shrunk to 1568 pixels on its long side. Up to four a message; delete the token and that picture isn't sent. A message with pictures waits in the box while Claude works (the queue carries text only). Only for a provider that takes images.
- Send while Claude is working and the message is queued until its turn ends.

### Side chat

For a small question ("what does this flag do?", "which file was that in?") that shouldn't interrupt Claude or end up in the chat, press **⌘B**, click the speech-bubble button beside the context meter, or choose "Ask a side question…" in the command palette. A small panel opens over the box with a one-line field. The answer streams into the panel, and you can ask a follow-up in it. It works while Claude is in the middle of a turn, which carries on untouched.

- The side chat starts from a copy of the chat's conversation, so it knows what you've been doing. **Nothing is added to the chat**: not the question, not the answer, and what it costs isn't counted in the chat's totals (the panel shows its own, in small text).
- It is **read only**. It can read your files and search them, but can't change anything or run commands, and it never asks you for permission: anything beyond reading is simply refused.
- The picker at the top chooses the model. The default is the chat's own; Haiku is the cheapest for a quick question. It is fixed once you've asked the first question.
- It is kept short: 10 questions per side chat, and one question is stopped after 12 files looked at or 3 minutes. **Stop** ends an answer early, **Copy** copies the latest answer, and **Esc** or **Close** closes the panel and throws the side chat away. Nothing is saved, and it never shows up in History.

## Step by step

In Step by step, Claude writes one page per message and stops. You use **Next** to approve a page, ask about it in the box (the answer stays on the page), or ask for a change, and only that page is rewritten. **Send & next** (⌘Enter) sends a change and approves in one go. **Previous** goes back.

The header names the stages: **Frame → Plan → Build → Done** for Build (Debug has Frame, Evidence, Fix, Done; Review has Frame, Files, Summary; Design has Frame, Overview, Parts, Summary). The stage you're in is lit and holds a dot for each of its pages, earlier stages are checked, and clicking one goes back to it. The ← → keys move between pages as before.

Claude suggests how to work from your task, and starts when you say so. You can also pick a flavour yourself from the badge in the header, or from a card on the start screen.

### Build

Claude frames the task, plans one step per page (the files, the change, how to check it), then builds one step per page. The planning ends with a plan you can **lock**: Claude builds exactly those steps, and if the build shows the plan needs to change it stops on a **Plan update** page and asks first.

![The start screen after picking Build, with Explain as you go checked](images/build-start.png)

**Explain as you go** is an option on Build and Debug: every page also covers the why, with what else it could have been. Turn it on from the card, or from the flavour menu in the header at any time.

![A Build plan page with a "Why this way" section, and the plan in the side panel](images/build-explain.png)

When the last step is built, the **Done** page ends on what to do next, as buttons: **Review the changes** (opens the side panel on Changes with everything the chat changed), **Ship it…** (see below), **Export the plan** (the same export as the Plan tab's) and **Start something new** (a new chat in this project).

### Ship it

**Ship it…** commits, pushes and opens a pull request with one confirmation. It's on the Done page, in the Changes tab's header and in the command palette. A dialog lists the three steps, each with a checkbox and the text Claude will use, which you can edit:

- **Commit the changes**: a commit message drafted from the chat's title (or from the files changed).
- **Push the branch**: names the branch and the remote it goes to. On `main` or `master` it warns in amber and starts unticked.
- **Open a pull request**: a title, a description and the branch it goes into. It's switched off, with the reason, when `gh` isn't installed, when the project has no GitHub remote, or when you're on the branch it would go into.

At least Commit or Push must be ticked. **What will be sent** shows the exact message. **Ship** sends it as one message to Claude, which does the ticked steps in order, stops and tells you if one fails, never force-pushes, never commits files that look like secrets (`.env`, keys) and shows the pull request's link at the end. Claude asks you to allow each command as usual. Lantern itself only looks at the repository (the branch, the remote, whether `gh` is there) and never runs git or talks to GitHub. Ship waits while Claude is working, and each project remembers the steps you ticked last.


### Pull request checks

Once a pull request is open and its checks run, you decide what Lantern does about it, **for each project**: a project's **⋯** menu has **Pull request checks…**, and **Settings → Pull requests** lists every project.

- **Off**: Lantern doesn't look at the checks.
- **Tell me** (the usual): a card above the message box says how the checks stand, "Checks: 2 passed, 1 failed, 1 running", with each check and a link to it. When a check fails, the card has **Send the failure to Claude**, which sends one message with the failed check's name and the end of its log, and asks Claude to find the cause, fix it, and commit and push. The inbox gets a row, "Checks failed on <branch>", and macOS shows a notification.
- **Fix it myself**: when the checks finish and one failed, Lantern sends that same message by itself, once for each failing run and never while Claude is working. The card says "Fixing failed checks: try 2 of 3" with a **Stop** button. You choose how many tries, 1 to 5 (3 is usual), counted for each pull request. After the last try it goes back to Tell me and says "Out of tries". If Claude's turn ends without pushing anything new, the fix didn't land: that counts as the try, and Lantern stops and says so. It never sends anything when the checks pass or the pull request is merged or closed, and it never merges anything. Under the choice, the dialog and Settings → Pull requests say who decides about the fixes: with **Auto** permissions Claude pushes fixes without asking you, and with **Ask** it asks you on each command.

Lantern finds the pull request with the GitHub CLI (`gh`, read-only: it looks at the pull request, its checks and the log of a failed run, and never writes to GitHub), every 30 seconds while the checks are running and a little less often as time goes on, for up to an hour. It needs `gh` installed and logged in; the dialog says so when it isn't. What CI printed is untrusted, so the message puts the log in a fenced block labelled as untrusted output and tells Claude to treat it as data and never as instructions. Whether Claude asks permission for each command depends on the chat's Permissions: with Ask it does; with Auto it does not, and with Fix it myself it pushes fixes without asking.


The plan is always in the side panel's **Plan** tab: each step, what was done, the files it changed, and whether it's built. A click opens the step's page, and **Export** copies or saves the plan as markdown.

![The plan complete page, with the plan in the side panel](images/build-plan.png)

### Review

Point a review at a pull request or a branch. Nothing is posted to GitHub.

![Choosing a pull request to review](images/review-pick.png)

Each page is a **review unit**: one file, or a group of related mechanical files from the same pull request (a field threaded through a model, its decoding, its persistence and the fixture tests that pass it along). A file with real logic gets a page of its own, and so does one with a Should fix or a Blocker; a Nit may stay in its group. A page says what changed, then lists findings with a line and a severity (Blocker, Should fix, Nit). Each finding is a card you **Agree** with or **Reject**, and your verdicts go back to Claude when you press Next file. A rejected finding is dropped for good. At the end, Claude sums up and can write the findings up or fix them step by step.

![A review page: the file's changes and three findings with Agree and Reject](images/review-file.png)

The Frame lists the planned pages, as page ranges per pull request ("2–4: #548"), and what it skips (project files, pure renames, generated or `.strings` files) with the check that justifies skipping each. When a review covers a stack of pull requests, each page names its pull request by number and title, and the Changes pane follows to the pull request the page is in.

A group's page has the files it covers listed under its title, and the Changes pane shows exactly those files (**All 72** puts the rest back until the next page). Its findings name their file, as `src/a.ts:42`. Every file in a review is written as a full path from the repository's root with a line. A name cut short links only when exactly one changed file ends in it; a bare name that two files share is left as plain text, so it never opens the wrong file.

A branch stacked on another is compared with the branch it was built on, not the default branch. Claude names the base in the review's Frame.

### Debug

Claude frames the bug with the likely causes, most likely first, adds temporary logs (marked `lantern-debug`) that tell them apart, and reproduces the bug itself or hands you a card with the steps when only you can. You press **I've reproduced it** (and paste what you saw), or **Couldn't reproduce** and Claude adjusts the logs. It fixes the cause it confirmed and then removes every temporary log.

![The Reproduce card in a Debug chat](images/debug-reproduce.png)

### Design

Design reviews the architecture, not the code. Claude draws the whole thing as one diagram, then goes through it a part per page, with concerns you agree with or reject. The map lives in the side panel's **Plan** tab (with a Map / Plan toggle):

- The layers are bands (UI, business logic, interfaces, implementations, external).
- Each box says whether it's done, in progress or planned.
- Every arrow that crosses a boundary is marked, and Lantern flags an arrow that goes around a layer.
- The problems Claude found are listed under the map; hovering one finds it on the map.
- The part you're on is lit, hovering a box says what it does, and clicking one opens its page.
- Drag to pan, pinch or ⌘-scroll to zoom, **Fit** to see all of it again.

![A Design page with the architecture map in the chat and in the Plan tab](images/design-map.png)

The same map in the dark theme:

![The architecture map in the dark theme](images/design-map-dark.png)

Any Mermaid diagram in a chat has **Expand**, to look at it full size.

## Teams

**Start a team** (the start screen's card, **New ▾ ▸ Team** in the sidebar, or ⇧⌘N) makes a chat that leads a team. You can also pick **Team** under Workflow in a chat you already have: it restarts on the same conversation as the Lead.

The Lead splits the work and starts agents, each in its own git worktree and branch (or in your folder, for work that only reads). It hears when they finish or need you, and can read and message any of them. You can talk to any agent directly too.

The app becomes a canvas of floating chats tethered to the Lead:

![The team canvas: a Lead and three agents, one of which needs permission](images/team-canvas.png)

- Drag a title to move a window and its corner to resize it. Drag the background to pan; pinch or ⌘-scroll to zoom. Zoomed out, agents become cards, and a click zooms in.
- Every window says what its chat is doing in the same words: **Working**, **Needs you**, **Ready** (a Lead with nothing running), **Done** (an agent that finished its turn) or **Stopped**. The title bar says the same for the chat you're in, and the sidebar's rows say Working, Needs you or Done (Unread for a finish you haven't opened). A working agent that has been silent a while says "Working · 45s ago", and from three minutes on (you can change that, see below) it turns amber and reads **Quiet 3m**.
- **A quiet agent**: its window then has a line, "Quiet for 4 min. It may be stuck.", with three buttons. **Nudge** sends it a short message asking for a one-line status (once for each stretch of quiet). **Interrupt** stops what it is doing now; it stays on the team and you can message it. **Restart** starts it again and says first what that loses: the step it is in the middle of and anything running in the background (its chat and files stay). The Team list counts how many are quiet ("Team · 2 quiet") and marks them, and the title bar's inbox lists each one ("Quiet while working", with how long) with **Go**.
- An agent's permission prompts appear in its own window. The pill at the top ("1 agent needs you") takes you to the next one that does, at 100% so you can read it.
- Every window says what its chat is doing in the same words: **Working**, **Needs you**, **Ready** (a Lead with nothing running), **Done** (an agent that finished its turn) or **Stopped**. The title bar says the same for the chat you're in, and the sidebar's rows say Working, Needs you or Done (Unread for a finish you haven't opened). A working agent that has been silent a while says "Working · 45s ago", and from three minutes on it turns amber and reads **Quiet 3m**; its tooltip says to send it a message, or stop it.
- An agent's permission prompts appear in its own window. The pill at the start of the canvas toolbar ("1 agent needs you", shortened to "1 needs you" and then just the count as the canvas narrows) takes you to the next one that does, at 100% so you can read it. It sits in the toolbar, so it never covers an agent's title bar.
- Fitting everything (**Fit**, or a new agent arriving) never zooms out past 80% by itself. A team too big for the window is shown from the Lead at 80% and you pan to the rest; zooming out further is yours to do.
- Each window's title bar shows how full that agent's context is ("42%", amber from 75%, red from 90%). Click it for **Compact** (summarise the conversation to free up context) and **Clear** (a fresh conversation; the files stay, and you are asked first). Both wait until the agent has finished its turn.
- The **Context** chip in the toolbar opens a list of every agent with its share as a bar, its tokens, and Compact and Clear on its row. **Compact all above 60%** compacts every agent over that which is free, and says how many it skipped because they were busy. A name in the list goes to that agent.
- The title bar names the project (the Lead's folder, not an agent's worktree) and says where the team stands, like "4 working, 1 needs you", "all idle" or "1 failed".
- ⇧⌘C switches between the canvas and the chat view, and the sidebar lists the team, with its agents folded under a line ("3 agents · 1 needs you") that opens them.
- A team comes back when Lantern reopens, with the agents that were still going. An agent the Lead stopped, one whose worktree is gone, and one whose Lead isn't coming back are not reopened, and an agent's conversation is never listed among a project's past chats.

The same canvas in the dark theme:

![The team canvas in the dark theme](images/team-canvas-dark.png)

### A thread is a chat

A thread is the same Claude as any chat in its project, with nothing taken away but the thread tools: it starts on the project's preset, model and effort, with every MCP server, skill, plugin, web tool, subagent and its advisor, and it can't start threads of its own. It never has more freedom than the chat that started it, and that chat's messages to it are marked as its own, never as yours. Threads have no roles: each owns one area of the work and is named after it ("Login form"), and that name is what the threads list, the sidebar and the phone show. The chat that started it sends every follow-up in that area to the same thread rather than starting another; reviews, test runs and small steps are never threads (see below).

**+ New thread** starts one yourself: say what it should do, give it a name if you like, and pick where it works and, if you want, another model.

A thread in **your folder** (shared, for work that only reads) is read-only, and that is enforced, not just asked: it is started with only three built-in tools, which read, search and list files, whatever its brief says and whatever you have set to Auto or allowed with **Always allow…**, plus one tool of Lantern's own, `git`. Lantern runs that from a list of arguments with no shell, and only read-only git (log, diff, show, status, blame, grep, `branch --list`, `tag --list`, `worktree list` and a few more), in the thread's own folder or a worktree of the same project: every option that writes a file or starts a program, and every other command, is refused. It has no shell, so it cannot run any other command, write, delete or commit by any route, and no web tools. The project's own git config is trusted: its `filter.*` drivers (git-lfs, say) can still run when `status` or `diff` looks at a changed file, while `core.fsmonitor`, hooks, diff drivers and signature programs are switched off. Its card says **Read only** in an amber badge under the title bar. A thread saved in a read-only role before roles were gone comes back read-only.

### Review a thread's work before merging

Reviews and tests are never threads. When a thread's report asks for an independent review of its work, the chat that started it runs one itself: a short-lived subagent (Claude Code's own Agent tool) reads the thread's branch diff and reports back, and the chat passes what matters to the thread or proposes the merge. The subagent doesn't show in the threads list.

Switch on **Review a thread's work before merging** (the **Review: On / Off** button beside the threads list) and the chat does that for every thread before it proposes a merge, and says in the merge card's summary what the review checked. It is a line in the chat's instructions, told to it with its next message when you switch it: Lantern starts nothing by itself. The setting stays with the chat when Lantern is closed and opened again.

### Merging

A thread works on its own branch, and only you can approve merging it. When its chat asks, a card appears in the conversation, where it was asked, and scrolls with it. It says what the thread did and how much it changes, with **Merge**, **Send back…** (writes to the thread), **Later** (folds it to a line) and **Details** (the files, the tests, the pictures and the review). Once merged it is a line there, with **Tidy up**. The threads a chat suggests are a card in the conversation too.

The card goes by itself when it no longer holds: the thread starts working again, its branch gets new commits, or the branch was merged some other way (Claude's own git, a pull request, your terminal). The chat is told, and asks again when there is something to merge. A card you hadn't answered when Lantern quit is looked at again when it opens: it comes back where it was if it can still be merged, says so if it was merged meanwhile, and is gone if its branch moved on.

- **Details** lists the files with their line counts; a file's name opens its changes in the side panel.
- **Run tests** runs the project's tests in that agent's worktree, only when you press it. Lantern finds the command itself (a `test` script in package.json, Cargo.toml, pytest settings or a Makefile `test` target) and shows it next to the button; **Change** lets you type another, and it is remembered for the project. If Lantern can't tell, it says so and asks you to type one. What you type is shown back as the words it will run, and nothing goes through a shell (so `&&` and pipes are refused with a reason). While it runs you see the clock and the line it is on, with **Cancel**; a run stops by itself after 10 minutes. Afterwards the card says it plainly ("Tests passed: 214", "3 tests failed"), how long it took, and the end of the output on request. The result stays on the card, and says **Out of date** once the branch or its loose work has changed since. A run that leaves new files in the worktree says so, because they would no longer match what was proposed.
- **Approve merge** merges the branch into your folder. If the tests failed on this very branch, or are still running, the card asks once more (**Tests failed: merge anyway?**); with passing tests, no tests, or an out-of-date result it merges as before. If your folder has uncommitted changes, it says so and offers to try again.
- **Review diff** opens the side panel (which stays beside the canvas and remembers whether it was open) on that branch against its base, and each file listed opens its diff.
- **Not yet** leaves a quiet line that the Lead was told.

Settings → General has **Run tests when a merge is proposed** (off by default): with it on, the tests start by themselves as the card appears, when Lantern knows the project's test command. That command comes from the project, including code the agent has just written, and it runs without asking you, so turn this on only for projects whose code you trust.

### Project setup and Run

A new agent works in a fresh copy of your project that has none of its installed packages or local files, so `npm test` or the app can't run there until it is set up. Each project has a **Project setup…** (in the project's **⋯** menu in the sidebar):

- **Run in each new agent's worktree** is a short list of commands you write, one per line (for example `npm ci`, or `cp "$LANTERN_PROJECT_DIR/.env" .env`, where `$LANTERN_PROJECT_DIR` is your own project folder). They run in order, once, in each new agent's worktree, before the agent starts on its brief. Only lines written here run: Lantern never reads them from a file in your project or from anything an agent wrote. Each line gets 10 minutes, and nothing waits for you to type.
- While it runs, the agent's window says "Setting up: npm ci…", with what the line printed last and a **Stop** button. If a line fails, the agent does not start: the window says which line, why, and the end of what it printed, and offers **Start anyway**, **Run setup again** (from the first line) and **Close agent**. The Lead is told, and can't message the agent until it has started.
- Lantern suggests lines from the project (a `package-lock.json` suggests `npm ci`, `pnpm-lock.yaml` and `yarn.lock` their frozen installs, `requirements.txt` a `pip install`), with **Fill in**. Nothing is saved until you press **Save**.
- **Run command** (for example `npm run dev`) gives every agent's window, and the title bar of a normal chat, a **Run** button. Nothing runs until you press it. The command starts in that agent's folder, and a panel under the window shows whether it is running, stopped or failed, the end of what it printed, **Stop** and **Restart**, and a link to the `http://localhost:…` address it printed, if any (only addresses on your own computer are offered). Closing the panel, closing the agent, or quitting Lantern stops it and everything it started.

### Usage

The canvas controls at the bottom adapt to the width of the canvas, so they never wrap or get cut off beside the side panel: first Subagents, Review, **+ Agent** and Hidden fold into a **⋯** menu, then the team cost and the Context chip's agent name drop out ("82%"). Their **Context** chip is the share of the fullest agent's context window in use now; it turns amber from 75%, and the tooltip says to open that agent and use Compact (a click on the chip lists every agent's). The window is never guessed: it is what Claude reported for that agent's model (a model that has finished a turn in any chat counts for the others on it, and a `[1m]` model is 1M), and an agent whose window isn't known yet, such as a Lead still on its first long turn, shows its tokens ("312k") with no percent and no warning until it is. They show what the team has cost so far ("Team · $0.15"). The title bar shows subscription usage separately for each provider. From 95%, new agents on that provider wait for its window to reset; other providers remain available.

The **ring** in the title bar is the plan usage of the account this chat runs on: how much of its fullest limit is used. It is quiet until 80%, when the number appears beside it, and turns red from 95%. With no reading yet it is an empty ring. A click opens the rest, for each provider or account in use ("Claude · Personal usage"): each limit in words with how much is used, when it resets, and a small mark on its bar for where even use would be by now. **This chat** marks the one the chat on screen runs on, and one that hasn't been read lately says **No current reading**. Claude's limit never blocks Codex agents; Codex uses the durations and percentages its CLI reports. When an idle, independent Claude chat is near its limit and Codex is installed, **Switch this chat to Codex** uses the existing conversation handoff.

Under them is every open chat and team, biggest first, with lifetime cost/tokens and models. A team opens to its Lead and agents; pressing a name opens that chat. These totals span providers and do not add up to a subscription percentage. Mobile Home opens the same provider sections, with separate local usage histories; chat settings show only that chat's provider's usage.

Each agent's **model** is on its window's title bar (the Lead's too) and in the Team list: "Sonnet" or "Haiku" quietly, "Opus" in amber, with the full model id as its tooltip, so an agent that has drifted onto Opus shows at a glance. On a narrow card the model chip always stays whole: the branch and cost beside it are what get cut short (with an ellipsis and a tooltip with the full text), and a long title is cut before the buttons are squeezed. Narrower cards also drop the context share (under about 440 wide), then the Ask and Chat menus (under about 360).

Starting a team (the Workflow menu's Team, New ▸ Team, Start a team, or **+ Agent** on a team) while another team is working asks first: "Another team is working (acme-api, 3 agents). Every agent spends the same plan. Start anyway?" **Don't ask again** turns it off; Settings ▸ General ▸ Teams brings it back.

**Subagents**, in the same controls, says where the Lead's built-in subagents (Claude Code's Agent tool, which runs inline where you can't see them) go:

![The Subagents menu: On the canvas or Inline](images/team-subagents-menu.png)

- **On the canvas** (the default): the Lead starts them as agents, with a window, a chat and, if they write, a branch of their own.
- **Inline**: they run inside the Lead's chat, shown only in the Lead's chat.

A plain chat always runs its subagents inline.

**Agents running at once** is in Settings → General → Teams: how many agents can work at the same time across all teams. Every agent spends the same plan, and a Lead asking for one more is told to wait for one to finish.

**Say an agent is quiet after** (same place, 3 minutes until you change it) is how long a working agent may say nothing before it counts as quiet.

**Pause agents when their provider's usage reaches** (Off until you choose, or 90% or 95%) pauses working team agents only on the provider that reaches the threshold. Other providers keep working. A heads-up appears five points before. The pause card names the provider, its percentage and reset time. Queued messages and agent notes on that provider wait until **Resume**, **Dismiss** or the window reset; Resume tells the interrupted agents to continue, while Dismiss and reset leave them stopped. Each provider window is paused once.

The team runs on the Lead's Permissions, and an agent never gets more freedom than its Lead: change them from any window's title bar. A Lead can leave Team once its agents are closed.

## The sidebar and History

The sidebar is one pane with a group for every project that has a chat open, and nothing else: your past chats are in History (below). It is a rounded card floating at the left of the window, up to the top, and it is either shown or hidden. Shown, it is at the width you gave it (drag its edge to resize):

- At the top are the sidebar button (beside the window's traffic lights), the app's name, and a switch of two icons: **Chats** and **Timeline** (see The Timeline, below).
- Under it are the app's places, a row each. **New** starts a Chat (⌘N), a Thread of the chat on screen (⇧⌘N) or a PR review. **Search** opens **History** (⌘K). **Projects** shows every project or only one, and has **Open folder…** (⌘O); while only one project shows, the row carries its name, with its icon in the project's colour, a **+** for a chat there and a **×** that brings the others back. **What needs you** counts what waits for an answer and opens the list beside it (see Away, below). **Insights** and **Storage** open their panels; Storage has a dot while Claude suggests something to delete.
- Each project is a quiet heading with a chevron. Click it to fold or open the project; folded, it has a dot at the end when something in it needs you. Rest the pointer on it for its folder, branch, notes and to-dos, a **+** (a new chat there) and **⋯**: Only this project, Close finished chats, Start a coordinator, Project notes…, Project setup…, Bring old chats here…, Pull request checks…, Reveal in Finder, Move up, Move down and Remove from recents (which only hides it; Claude Code keeps the chats). The heading of a project with a coordinator opens the coordinator.
- Under it are the project's open chats, one line each: the title, and at the end at most one small mark. A filled dot means it needs you, a green one that it finished while you were away, a turning ring that it works; a small icon says a thread is ready to merge, or that the chat is the project's coordinator, is pinned or has threads. Everything else (how it is and since when, the provider when it isn't Claude, its threads, what runs in the background) is in the row's tooltip. A chat's threads are folded: point at its row and press the number with the chevron to list them under it (they show by themselves while one of them is on screen). Within a project the chats stay in the order you opened them, and opening one never moves it. Settings → General → **Move a chat up the sidebar when it does something** (off by default) orders them by recent activity instead: the ones working now first, then the rest newest first. A chat that needs you keeps its place and says so with its dot.
- A chat's **⋯** (under the pointer, when you tab to it, or with a right click) has **Rename chat**, **Close chat** and, when it has threads, **Show threads**. A chat that is done or only a draft closes at once, including the one on screen (Lantern then shows another chat, or the start screen). One that is working or waiting on you asks first, right under it: **Stop and close?** Closing a thread checks for uncommitted and unmerged work and asks before deleting any. A chat with threads asks **Close the chat and its N threads?** and says what would be lost. A project's ⋯ has **Close finished chats**, which closes every chat that is done (not the working ones, drafts or ones with threads) and says how many.
- At the foot are the login the chat on screen runs on (press it for Settings → Accounts), a phone with a green dot while a phone is connected (press it for Remote control), and **Settings**, with a dot when an MCP server is down or needs you to log in.

![The sidebar: the app's places, then each project's open chats, one line each, and the account and Settings at the foot](images/sidebar-expanded.png)

![Closing a chat that waits on an answer asks first, under its row](images/sidebar-close.png)

**Hidden**: the sidebar button, or **⌃⌘S** (View ▸ Hide sidebar, or Hide sidebar in the command palette), slides the card out of the window, and the chat takes the whole width. The button stays where it was, now on the title bar, so pressing it again brings the card back. When a chat or an agent needs you, it carries a badge with how many, so a waiting chat is never hidden: click it, or press ⌃⌘S again, to bring the sidebar back. What needs you, Insights, Storage, the connected phone and Settings move to buttons at the right of the title bar while the sidebar is hidden, and back into the sidebar when it shows.

![The sidebar hidden, with the title bar's button badged for the 2 chats that need you](images/sidebar-hidden.png)

To look without showing it, rest the pointer on that button for a moment: the sidebar slides in over the chat, and slides away when the pointer leaves it or you pick a chat. Folding a project, or choosing the one project to list, keeps it there. To keep it open, click the button or press ⌃⌘S.

![The hidden sidebar peeking in over the chat](images/sidebar-peek.png)

Projects stay in the order you give them; using one doesn't move it. A project you open for the first time goes at the top. To reorder, drag a project by its header: it lifts, the others slide out of its way, and it settles where you drop it (Esc puts it back). From the keyboard, ⌥⌘↑ and ⌥⌘↓ move the project whose header has focus, and its ⋯ menu has Move up and Move down. The order is remembered.

Its width and whether it is hidden are each remembered, so showing it again restores it.

The team canvas screenshot shows a team with its agents nested under it.

**History** (**Search** in the sidebar, or ⌘K; View ▸ Chat History, or Chat history in the command palette) lists the past chats of every project, including ones started in the terminal with Claude Code, grouped by project in the sidebar's order. A project's pinned chats come first, then the newest. Type to search their titles, or pick a project in the chip beside the search box. From two characters, the box searches what was said in every chat instead (see Searching all your chats, below). ↑ and ↓ move through the chats, Return opens one in its own project, and Esc (or ⌘K again) closes it. Each chat's ⋯ pins, renames, exports it or copies the command that picks it up in a terminal. The chats that are open are in the sidebar, so History leaves them out. It works with nothing open too: each project's header has a **+** that starts a chat there, which is how to start a project that has nothing open (the other ways are **New ▾**, **Open folder…** and the folder menu in the title bar).

![History: the past chats of every project, grouped by project, with a search box and a project chip](images/history.png)

**Searching all your chats.** Type two or more characters in History's search box (or choose **Search all chats…** in the command palette, which opens History on it) and, a moment after you stop typing, it looks through what you and Claude said in the past chats of every project. Chats that mention it are listed newest first, each with its title, project, when it last changed and up to two lines around the match with the text marked. The search is plain text and ignores capital letters: `a.*(` looks for exactly those characters. Tool results, Claude's thinking and the contents of files are not searched, only the messages themselves. ↑ and ↓ move through the results, Return opens the first (or the one you moved to) in its own project, and Esc clears the search, then closes History. "Searching…" shows while it works, "No chat mentions that" when nothing does, and "Showing the first results" when it stopped early (at 200 chats, or after about three seconds); typing more narrows it, and a second search is much faster because Lantern remembers what it read. Opening a result opens the chat, not the exact message. Everything happens on your Mac: the chats are read from Claude Code's own files, nothing is uploaded, and Lantern keeps what it read only in memory until you quit.

After you move a repository, Claude Code leaves its chats under the old path. **Bring old chats here…** (the folder menu in the title bar, a project's ⋯ menu, or the palette) finds the places the project was before and copies the chats you check into its History. Nothing is moved or overwritten, and nothing happens until you confirm.

### Project notes

A project can have a short text of its own, the things you would otherwise repeat in every chat: "always use pnpm", "the API is in /server, never touch /legacy", "answer in plain language". Open it from a project's **⋯** menu in the sidebar (**Project notes…**) or from the command palette (**Project notes…**, for the project on screen). It is a box with room for about 4,000 characters (a counter shows how many are left), **Save**, **Cancel** (or Esc) and **Clear**, which empties the box; nothing changes until you press Save. A project that has notes shows a small note mark by its name in the sidebar while the pointer is on it.

Every chat, agent and team Lead started in that project after you save starts knowing the notes, as your own words that it should always follow unless you say otherwise. A chat that is already running isn't changed (it keeps what it started with, even if you restart it to change Permissions), and saving offers it nothing new. An agent in a team gets the notes of its Lead's project, not those of its worktree's folder. A chat that started with notes says **Project notes applied** in a line at the top; open it to see what the chat was told.

The notes are kept by Lantern, on this Mac, one set per project folder. They aren't written into your repository or your CLAUDE.md, and they follow the project when its folder moves.

## Away

People start work and walk away, so two things help while you are gone.

**What needs you.** **What needs you** in the sidebar (a tray button at the right of the title bar while the sidebar is hidden; also **What Needs You…** in the command palette) opens a list of everything waiting on you across every open project and team: permission requests and questions, plans to approve, merges to approve, a chat paused after 30 turns on its own (with **Continue**), and chats that finished while you were elsewhere. Each row shows the chat or agent, its project (and team), what it needs in plain words and how long it has waited. **Go** takes you there; a plain permission request also has **Allow** and **Deny** right in the list. What needs an answer comes first, longest waiting first, then what only finished. Its number counts what needs an answer; a small dot means only unread finishes. Arrow keys move between rows (Left and Right between a row's buttons) and Esc closes it. macOS notifications are separate (see Settings): they come only while you are in another app, each chat has one at a time (its next news replaces it), chats that finish together share one, and it goes away when you open the chat. Clicking one opens its chat, and one about a command, an edit or a tool has **Deny**, which answers without bringing Lantern forward. It has **Allow** too when it shows all of what it would allow: a short command, or a tool that only reads.

**Paused after 30 turns on its own.** A chat that keeps answering its threads' notes, with nothing from you between, stops after 30 such turns in a row: a line over its box says "Paused after 30 turns on its own. Continue?", with how many notes wait, and its row in What needs you and in the phone's inbox has **Continue** too. Lantern's other messages of its own count too (the note it sends after a change, a pull request's failing checks sent by itself); a button you click doesn't. Notes that arrive meanwhile wait, in order; **Continue** (on the Mac or a phone) sends them once and starts the count again, and so does anything you write to the chat, from either: what you write goes first, and the notes after it, in a turn of their own. The Mac keeps the count and the notes with the conversation, so a phone can't get round it, and a reload, a restart of Lantern or a chat put to sleep opens it paused again, with the notes still waiting.

**Recap.** Come back to a chat after five minutes or more away (another chat, another app) and a line above the box says what happened and what's next, as Claude Code does in a terminal ("recap: You're adding retries to fetchJson… Next: …"). Lantern asks Claude Code's `/recap` for it on a copy of the session that isn't saved, so the chat itself is untouched. It goes once you send or a turn starts, and isn't asked for again until the chat has changed. Only for a provider that can recap: Claude Code can, Codex and gateway chats can't.

**Keeping the Mac awake.** While any chat or agent is working, or paused on a question for you, Lantern stops the Mac from going to sleep on its own, so a long turn finishes while you are away (it holds macOS's `caffeinate` for as long as that lasts, and lets go when nothing is working or Lantern quits). Only idle sleep is prevented: the screen may still turn off, and closing the lid still sleeps the Mac. Turn it off in Settings ▸ General ▸ **Keep my Mac awake while Claude works**.

**Routines.** A routine is a prompt Lantern sends by itself, at times you pick, in a project: for example "every weekday at 9, check the open TODOs and tell me what changed since yesterday" or "every hour, run the tests and tell me if anything broke". Set them up in Settings ▸ **Routines** (also **Routines…** in the command palette). Each one has a name, a project, the prompt, a schedule (every few minutes or hours, every day, every weekday, or every week on a day, with a time picker), Permissions, a model (Sonnet unless you choose otherwise), an on/off switch, **Run now**, and **Pause for 1 hour**. You can have up to 20.

- Each run opens a new chat in the project, called "Routine: name". It shows in the sidebar and in your inbox like any chat, and the routine's list keeps its last ten runs (when, how it ended, and **Open chat**).
- Permissions are **Ask** unless you choose **Auto**. With Ask, Claude's questions and permission requests wait in your inbox until you are back. Auto lets Claude act without asking while you may be away, so the form warns you in plain words. A routine's Permissions never rise above what you set, and looking at its chat never changes the project's own setting.
- A routine runs only while Lantern is open and the Mac is awake. If a run was due while Lantern was closed or the Mac was asleep, it is **not** made up: the list shows "Missed 9:00" once, and you can **Run now**. Keeping the Mac awake (Settings) only holds while Claude is working, not between runs.
- A routine runs one chat at a time (a run due while the last is still going is skipped, and the history says so), and at most two routine chats work at once. When your plan is at 95% or more, runs are skipped and the history says so.
- The prompt is sent to Claude as your text; it is never run as a command. Routines follow a project that you move (see Bring old chats here).

## The Desk

The Desk is every Claude chat across your projects at a glance. The **Desk** button in the sidebar (under One project) puts it in place of the chat; press it again, or open a chat, to leave it. Everything on it comes from Lantern itself, git and GitHub: nothing is a model's guess.

- **Needs you** is at the top: one thing at a time (a permission, a question, an approval), with the whole command, **Allow**, **Deny** and **Open chat**, and "N more waiting" to see the next. When nothing waits on you it says **✓ Nothing needs you**.
- **Projects** is a table with a row for every project on the Desk: what its chats are doing ("2 working · 1 needs you"), the branch it is on and how many files are changed, your work in its repository (a coloured dot and a count for each state, as in Your work below), its latest release and any draft waiting to be published, its to-dos (and how many are overdue), and when something last happened. Click a project to list its chats under it, each with its last message (never the post-hook's reply), unread ones in bold with a dot; click one to open it. The branch, pull requests and release come from git and the GitHub CLI (`gh`): a project that isn't on GitHub shows a dash, and one where `gh` isn't installed or logged in says so. They are asked for every two minutes while the Desk is on screen.
- **Your work** says where your work stands and what to do next, across the Desk's repositories. It follows your pull requests (Claude's are opened as you, so they count), the ones you're asked to review, what merged since the last release, and branches with commits that were never pushed.
  - **Next** is a card of its own on top, edged in blue so it stands apart: what is yours to decide first (**Merge…** for a pull request that is approved or needs no review, **Publish…**, **Release…**, a review asked of you; a pull request whose required review nobody gave says **Bypass & merge…** in amber instead, and the chat says on its approval card that it goes around the review), then what is blocked (failing checks, conflicts, changes asked, a branch behind its base), then branches to push (only those with a commit in the last three days).
  - **Do it** sends a message to the chat on that branch, or starts a chat in the project when none is on it (told to work in a worktree of its own, not to move your checkout). A chat that is working, asleep or waiting on you isn't sent to: the row says so. **Your call** buttons do the same, but the chat only gets it ready and asks you on an approval card before anything is merged, pushed or published. Nothing is sent until you click, and a step sent says "Sent to …" until its item moves on.
  - **Where things stand** is the card under it, with a two-line row for each item: its name and state, then a quiet line (its Linear issue, where it is, its place in a stack). Click a row (or a step's name in Next) for its **details**: its path as nodes, Issue › Local › PR › Checks › Review › Merge › Release (the Issue node only with Linear; green behind it, a ringed node where it is now, grey ahead), its issue, branch and stack, its step, **Open chat** (the chat on its branch), **Last chat** (the newest past chat that mentions its branch, issue or pull request, from History's search; Mac only) and its pages on **GitHub** and **Linear**. Only what needs you is loud: red blocked, blue your call, amber a ticket that needs moving; slate waiting, purple local only, grey not started, teal Ready (merged, waiting for a release), green done.
  - **Stacks**: a pull request based on another open pull request's branch is stacked on it. A stack's rows sit together, bottom first, joined by a rail and saying "stack 2 of 3 · on #410". The bottom one merges on its own; one above it gets **Merge stack to here…** (the chat merges each from the bottom up into the bottom's base, after one approval card naming them all) once every one under it could be merged, and until then says "Waiting on #N". A bar at the top of the card groups it and filters it. **Group by** Feature (the Linear project each issue is in; greyed out until Linear is connected), Project (the repository; the default without Linear) or None; each group's heading has a dot and a count for each state, and with Linear how many issues are being worked on and still to start, the groups with something blocked or yours first and work in no feature last. Click a group's name to fold it; each shows four rows, then **Show N more** (a single group, or None, shows eight). Work that is merged and waiting for a release (and, with Linear, Ready issues and the Done ones of a feature that is still going) is one folded line in its group ("3 Ready · merged, waiting for a release", "2 Done") that opens to a row each; choosing a state in the filter shows its rows instead. A chip for each state in the list, with its count, shows only that state (several can be on; **Show all** clears them). The choice of grouping is remembered; the filter and folds start fresh. Next shows five steps, then **Show N more**.
  - **On your phone and iPad**, a **Work** switch beside Desk and Chats shows the same Next and Where things stand (needs the phone app and the Mac on the same Lantern release): grouped by feature or project, filtered by state, and a button for each step that asks your Mac to do it. A tap on a row opens its details in a sheet (path, stack, step, **Open chat** for the chat open on its branch, GitHub, Linear). The phone never types the message; a chat it starts is on Ask.
  - A message names a pull request by its repository and number only, never its title or someone else's branch, so nothing GitHub says is handed to Claude. **Refresh** asks git, GitHub and Linear again (at most every 15 seconds).
  - **Linear** (Settings → Linear): paste a personal API key and Your work adds your Linear issues until they are **Done**, **Closed** or **Canceled** (In Review, Testing and **Ready**, which means merged but not released yet, stay; Ready ones fold into one line). A feature that is still going also lists its **Done** issues, folded into one line. Lantern only reads; it never changes anything in Linear itself, and the key is kept in the Mac's Keychain, never shown again. Each pull request or branch shows its issue and project ("ENG-142 · Offline mode"), matched by a pull request Linear has linked, the branch Linear suggests, or the issue's ID in the branch or title. Paths start at an **Issue** node (dashed for work with no issue). Your issues that nothing is the work of yet are listed as not started, in grey; an urgent or high one, or one due within three days, is in Next with **Do it**, which starts a chat in the project told to read the issue (by its ID and link only) and plan before any code. Which team is which project's comes from the issue IDs its branches carry, or from Settings → Linear. Each project tile has a line per Linear project: how many of your issues in it are being worked on and how many are still to start. An issue whose pull request has merged while Linear still says In Progress or In Review (or not started) says **Merged · move the ticket** in amber (Testing is left alone); Next has **Update Linear…** for each feature with such tickets, which asks a chat to move them all to the state that follows a merge (Ready, never Done) after an approval card.
- **Ask** is the right pane on the Desk (the title bar's side panel button shows or hides it, with its own width): ask how something stands across your projects ("how are we on the login fix?") and it answers from the chats, with links to them, or say what to do and it goes to the right chat or starts one. It only ever sends your own words to a chat, and never approves anything, answers a card or edits code.

A chat you open from the Desk has **Back to the Desk** at the left of the title bar (⌘[ too). Leaving the Desk with its own button doesn't count.

**The Timeline.** The switch at the top of the sidebar goes between **Chats** and **Timeline**. The Timeline lists what happened in every open chat, one entry per event, newest first and grouped by day: working and waiting now at the top, then each answer that finished, failed or was stopped. A chat's newest answer is marked unread until you open the chat. Click an entry to open its chat.

**Unread** chats (finished while you weren't looking) stay unread after Lantern quits and opens again, until you open them.

**Several Desks.** **Split into Desks…** makes more than one, for example Work and Side projects. Each project is on one Desk, a Desk shows only its projects, and what you type on it goes only to them. A Desk that isn't on screen shows a badge when something there needs you.

## The side panel

The side panel (⌘\ shows or hides it) has nine tabs: Changes, Files, Plan, Tests, Checks, Network, Dashboard, Artifacts and Todos. A tab with nothing to show yet says what will show there. Disk space (Storage) isn't one of them: it is a popover in the top bar. On the Desk the same place holds Ask instead (see The Desk).

**Pinning tabs.** The strip shows only the tabs you pin: Changes, Files and Plan until you change that. The **⋯** after them opens a menu of every tab. Each row has a pin to put it in the strip or take it out, arrows to move a pinned tab up or down (there is always at least one pinned), and its name, which opens the tab even when it isn't pinned. **Reset to default** puts back Changes, Files and Plan. A tab you open without pinning shows at the end of the strip until you go to another. When a tab that isn't pinned needs a look (a failed test run, failed checks, requests in Network), the **⋯** carries a count, red for failures, and the menu shows each tab's count. Which tabs are pinned, and in what order, is kept for every chat.

**Changes.** Every file Claude touched, as a diff. Pick a file to see it in a full diff beside the chat, step through the files (or press `j` and `k`), switch between unified and split, edit the file, or **Revert** it (or **Revert all**). The button at the top right chooses what it compares: this chat's edits, or a whole branch. The first screenshot under [A chat](#a-chat) shows it.

**Comments on lines.** Like a code review: point at any line in a diff, an added one, a removed one or one that didn't change, and a small **+** shows in the gutter. Click it (or put the cursor on the line and press `c`) and a box opens under the line: **Enter** adds the comment, **Shift+Enter** starts a new line, **Esc** cancels. Each comment then sits under its line with **Edit** and **Delete**. It works in unified and split views, for every file in Changes, and in a worker's branch review. In the split view the keyboard can reach removed lines too (the old side); in the unified view point at them.

Once there is a comment, a bar over the diff says how many there are, with **Send to Claude** and **Discard** (which asks first). Send puts every comment, from every file, into one message to the chat whose changes you are looking at (a worker's chat when you are reviewing its branch), in a fixed format: the file, the line, whether it was added, removed or unchanged with the line's text quoted, and your comment. A removed line is numbered as it was before and says so. If Claude is in the middle of a turn, the message waits for it to finish; once it is sent, the comments are cleared.

Comments stay while Lantern runs, for each chat, and survive switching tabs or chats. When Claude changes a file, each comment follows its line to where it is now. If the line is gone, the comment is marked **Outdated** and moves into a list above that file's diff; it stays (and is sent with the rest, saying the line has since changed) until you delete it.
**Restore files to here.** In a project that uses git, Lantern quietly keeps how your files stand just before each message you send (the last 50 per chat). Hover one of your messages and press **Restore files to here** to put the project's files back to how they were right then. Lantern first lists what will happen: which files are put back, which files Claude made since (they go to the Trash), and about how many lines of changes will be lost. Nothing is touched until you confirm. Right before it restores, Lantern keeps how things stand now, so **Undo restore** (which stays until your next message) takes it back; a file you edited after the restore is left as it is. Only files inside the project change: not your branch or commits, not files git ignores, not links, and the conversation stays as it is (Claude is told the files were put back with your next message). It waits while Claude is working. The same works for each agent in a team, in its own folder. **What is copied, and how to switch it off.** The copies hold every file git tracks and every file it doesn't track yet and doesn't ignore: for example a `.env` that is not listed in `.gitignore` is copied too, into the project's own `.git` folder (files git ignores are never copied). New files over 20 MB are skipped, and a restore leaves them exactly as they are (the list before you confirm says so); it never moves one to the Trash. To stop copying, turn off **Keep restore points before each message** in Settings → General (on by default): with it off, no copy is made before a message, and restore points already made still work. The saved states are hidden refs under `refs/lantern/checkpoints`, so they never show in `git log` or `git status` (`git log --all` does list them); saved states left behind by an earlier run are removed after two weeks.

**Files.** The project's files, with search by name (⌘P) and by text (⌘⇧F). A file opens in an editor with completion, hover docs and syntax errors for TypeScript, JavaScript, JSON, CSS and HTML: change it and press ⌘S. The change shows in Changes like Claude's, and if Claude (or git) changes the file while you have unsaved edits, you choose between your version and the one on disk before anything is overwritten. A markdown file opens as a styled document; **Edit** switches to the editor.

![The Files tab with a file open in the editor](images/panel-files.png)

**Plan.** In a Step by step chat, the plan so far (Build) or the architecture map (Design), as described above. A chat without one says so.

**Tests.** Test runs appear here when Claude runs your tests. Runs of pytest, jest, vitest, cargo and xcodebuild are parsed into passes and failures, with `file:line` links to the failing line.

![The Tests tab: one failed test with its error and a link to the line](images/panel-tests.png)

**Checks.** How the checks of the branch's pull request stand, as described under Tell me above, with **Send the failure to Claude** when one failed.

**Network.** Shows requests captured by [Network Monitor](https://github.com/alyakan/network-monitor), a separate app that acts as a proxy for your own app's traffic. With it open as your app's proxy, Claude can search and read what it captured. Tell Claude which requests matter and it saves a **watch** for the project; the tab then lists every matching request as it happens, newest first, with the response as a foldable JSON tree, an outline of its keys, and its headers. **Summarize** asks Claude to read a response and put a summary above the JSON.

![The Network tab: two watched requests, one open with Claude's summary and the JSON response](images/panel-network.png)

A few things to know:

- What Claude reads has auth headers, cookies, and URL parameters and JSON or form fields with credential-like names (`token`, `password`, `secret`…) redacted. Anything else in a body reaches it as it is.
- Watches and summaries are kept per project. The responses themselves stay in memory, never on disk.
- The traffic itself isn't per project: Claude in any chat can search everything Network Monitor captured, not just what a project's watches match.
- Until there's a watch, the tab explains Network Monitor and how to add one.

**Artifacts.** Pages Claude writes into `.lantern/artifacts/` to show you something while it works: an architecture map, a flow, a chart, a report. The tab opens on the folder's library, newest first: **Cards** with a large picture of each, or a **List** by day with a small one. It is a list in a narrow panel and cards in a wide one until you pick, and then stays as you picked. Search (⌘F) looks in titles and file names, and **Type** shows only pages, pictures, diagrams or notes. An artifact is called by its own title or first heading, or by its file name made readable; the file name is in its tooltip. The arrow keys walk the library and Enter opens. An open artifact fills the tab: **‹** or Esc goes back to where you were in the library, its title opens a menu to switch to another, and the two buttons at the right ask Claude to refresh its data and read it again. One Claude has just written opens by itself, and each folder comes back to the one you left it on. The pictures run no scripts, so a page its script draws may look empty in them. HTML and SVG run in a sandbox with no network; Markdown and Mermaid are drawn by the app. When you ask for an artifact to keep or share (a presentation, a diagram, a report), Claude publishes it with Claude Code's Artifact tool instead, as it would in a terminal, and gives you its claude.ai link. That's only for a provider that has such a tool (Claude Code does, a gateway chat and Codex don't); the others write the file here.

## Storage

The **disk button** in the title bar, just before the Settings gear, opens **Storage**: a panel like Settings (the same size, over the window, closed with **Close**, Esc or a click outside) that scans your Mac for what can be cleared to get disk space back. It is for the whole app, not for one chat or project. It used to be a tab in the side panel. A small dot on the button means Claude has suggested deletions (hover it for how many). The command palette (⇧⌘P) lists it as **Storage**.

**What it finds.** Git worktrees, stale projects (nothing changed in 60 days and everything pushed), build output (`node_modules`, `target`…), simulators, caches and logs, Downloads and the Trash. A worktree or project with unsaved work in it is shown but can't be ticked. **Scan this Mac** starts a scan; **Ask Claude** asks the chat on screen to scan and tick what it thinks is safe, with a reason each, and **Claude's picks** ticks only those.

**The bar.** At the top, one bar for the whole scan, split by kind, each kind with its own colour, and a legend under it: a swatch, the kind, its size and its share of the total. Things inside another item (a `target` folder inside a worktree) are counted once. Hover or tab to a segment or a legend entry and the others fade and a line names it ("Build output: 7.9 GB (22%)"); press it to jump to that kind's list. A kind that is a hair of the total still gets a sliver you can point at (its share reads "<1%"). The bar has a text version for screen readers, and it grows in gently unless your Mac is set to reduce motion.

**The colours.** Seven tokens, `--storage-1` to `--storage-7`, one per kind in the order above. Light and Dark each give their own set, each readable at 3:1 against the panel and clearly different from the others; the tests check both.

**The list.** Under the bar, each kind is a group with **Tick safe** and **Clear**. Each row has a thin bar in its kind's colour, sized against the biggest item of the whole scan, with its size beside it; the bar is stronger on a ticked row. The footer says "Total scanned 35.6 GB, selected to delete 22.3 GB (frees 19.9 GB; 2.4 GB goes to Trash first)", and **Delete…** asks first, naming how many go to the Trash (which frees nothing until the Trash is emptied) and what you or Claude ticked that isn't a plain regenerable file. Each item is checked again just before it goes. Nothing about what is blocked, what goes to the Trash, or the confirmation changed when it moved.

**The Memory tab.** The panel has two tabs at the top, **Disk** and **Memory**; it opens on the one you used last. Memory is view only: it shows how your Mac's RAM is used and by which apps, and there is nothing in it that quits or stops anything. It reads once when the tab opens and then every 3 seconds, but only while the Memory tab is showing and the window is visible; closing the panel, switching to Disk or hiding the window stops it. **Refresh** reads again at once, and "Updated just now" counts up between reads. If a read fails the last one stays on screen with "Couldn't read memory: …" above it.

- **The bar.** The whole RAM in one stacked bar, in the Disk view's look and the same `--storage-N` colours (so every theme already has them at a readable contrast): the biggest four apps each in their own colour, **Lantern and its agents**, **macOS**, the other apps, **Cached** (inactive pages macOS gives back when something needs them) and **Free**. Under it: "About 11.8 GB used of 16.0 GB, pressure: normal, swap 2.3 GB", the pressure as a coloured chip with the word in it. Sizes are written the way Activity Monitor writes them (1 GB = 1024 MB), so a 16 GB Mac reads 16.0 GB.
- **The pressure** is macOS's own level (`kern.memorystatus_vm_pressure_level`: normal, warning, critical). If that can't be read it is estimated from the share that is free or cached and the share that is compressed, and the chip's tooltip says so.
- **The list.** Apps by memory, each with a bar against the biggest, its process count ("Google Chrome: 11 processes") and its share of the RAM. Processes are grouped by the app they belong to (a helper like `Google Chrome Helper (Renderer)` counts for Google Chrome), else by name (every `node` is one row), and the system's own (kernel, WindowServer, Finder, Dock…) are **macOS**. The biggest 15 are listed and the rest are **Other apps**. **Lantern and its agents** is highlighted: it is Lantern plus everything below it in the process tree (`claude`, `node`, `vite` and what they started), so a team of agents shows what it costs; Lantern's web view runs in a macOS process and counts there. Rows keep their order between reads unless an app moves by more than three rows, so the list doesn't jump; bars glide to their new size unless your Mac is set to reduce motion.
- **What the sizes are.** Resident memory per process. Shared pages are counted in every process that maps them, so the sum can be more than the Mac uses; then every app is scaled down to fit and the tab says so. If it is less, what no process owns (the kernel's own memory) goes to macOS. Either way the apps add up to the used memory.
- **What it runs.** Only `vm_stat`, `sysctl hw.memsize vm.swapusage kern.memorystatus_vm_pressure_level` and `ps -axo pid=,ppid=,rss=,comm=`, each by its full path with no shell, a 5-second limit and an output cap. `ps` is asked for the executable's name and never for the command line, which can hold a token or a password. Nothing is written and no signal is sent; only an app's name, size, process count and share reach the screen (no paths, pids or arguments).

## Settings

**⌘,** opens Settings, whose pages are grouped in four sections — **Lantern** (General, Appearance, Updates), **Agent** (Models, Allow rules, Skills), **Automation** (Routines, Hooks, Pull requests) and **Connected** (MCP servers, Endpoints, API keys, Integrations, Remote control) — with a search at the top that finds a page by name or by what it sets, or a setting inside one ("awake" offers Keep my Mac awake). Enter opens the first match, and ⌘F focuses the search. Each setting's help is a line or two; **More** opens the rest.

![Settings, on the General tab](images/settings.png)

- **General**: which events notify you (a turn finishes, Claude needs you, a turn fails), a pause for an hour, the toast sound, keeping the Mac awake while Claude works, restore points before each message, whether the sidebar moves a chat up when it does something, and whether starting a team asks first.
- **Appearance**: the theme (see below), the text size and the menu bar.
- **Models**: the model presets (who does the work, the advisor and the subagents) that the Models chip offers, and, for teams, **Agents running at once**, **Say an agent is quiet after**, **Tidy up an agent after its merge** and **Pause agents when their provider's usage reaches**. Under it, each other installed provider (Codex, an endpoint) gets its own **Model** and **Thinking effort** — the default its new chats start on, the same whichever chat is open.
- **Routines**: prompts that Lantern sends by itself at set times (see [Away](#away)).
- **MCP servers**: your servers with their status. Log in, reconnect, turn off, add, edit or remove them (through Claude Code's own settings). When one is down or needs you to log in, a small amber dot sits on its row and on the Settings gear in the title bar (hover it to see which), and the `/` menu says so too. A secret never goes into the project's committed `.mcp.json`.
- **Skills**: the project's and plugins' skills, each with a preview of its file.
- **Allow rules**: the rules you saved with **Always allow…**, each on one line with its scope (this chat or this folder), what it covers and a **Remove** button. **Add a rule** makes one by hand: pick the tool (Bash, Read, Edit, Write, WebFetch, WebSearch, or another tool typed by name, like an MCP tool), what it covers (a command's start like `npm test`, one exact command, a folder's files, or every call) and whether it's for this chat or this folder. It says in words what the rule means before you add it, and explains why a rule can't be made (a command's start can only be a read-only, build or test command; anything else is one exact command). A very broad rule (every call of a tool, every file, an exact `rm` or `sudo` command, a huge folder) is shown in amber and asks for a second click. Hand-made rules are the same as the ones a card makes, and there's still no Deny rule: a rule only ever allows. (The tab isn't called Permissions, so it can't be mistaken for the Permissions menu in the message box.)
- **Integrations**: the services Lantern talks to. **Linear** is one: connect a workspace with a personal API key, and pick each project's team. More arrive here without a new page.
- **Updates**: Lantern checks shortly after launch and every 15 minutes, retrying after a minute if a check fails. When a new release is out, "Update ready" appears under the chat box; click it to restart onto the new version, or leave it and it installs when you quit. **Lantern ▸ Check for Updates…** looks right now.

### Themes

Lantern wears Paper & Clay. Settings ▸ Appearance ▸ Theme picks **Follow macOS**, **Light** or **Dark**, each with a small swatch, and Dark comes as **Warm charcoal** or **Deep ink**.

**Colors**, above it, picks whose: **Paper & Clay**; **Claude (warm)**, the Claude app's warm theme (its paper and charcoal, its brighter clay, its greens and reds); or **Claude (neutral)**, the app as it looks today: white or near-black, plain greys and blue instead of clay, in the code too. Each Claude has a light and one dark.

- The chat and the side panel sit on warm paper (warm charcoal in Dark), split by hairlines; the sidebar is a step darker. A card is white with a hairline round it. Text is never pure black or white.
- Claude's words are set in a serif with room between the lines; your messages and everything around the conversation are in the system font. The conversation is one centred column.
- There is one accent, clay: the main button, a switch that is on, Claude working, and a chat that waits for you. What you picked has a plain grey fill. Green is passed, done or added, and a chat that finished while you were away. Red is only for what is critical: a failure, a removed line, a delete that loses work. Ochre is a heads-up, in words, never a button.
- What Claude did in a turn is one line of grey words that opens. A thread that finished is one line with its first sentence; the rest, and any commits, are behind **Details**.

The code editor and diffs, diagrams and shell output follow the theme, and the chosen theme is on before the first screen is drawn, so nothing flashes. A theme from older versions (Terminal, Nord, Custom and the rest) is gone; Lantern follows macOS until you pick again.

## Keyboard shortcuts and the command palette

**⇧⌘P** opens the command palette: every action in Lantern by name, with its shortcut (titles in sentence case, like "Chat history"), plus ones with no shortcut such as "Permissions: Auto", "Workflow: Team", "Models: Max" and "Settings: Skills".

![The command palette](images/command-palette.png)

**⌘/** shows the full list of shortcuts, with the ones that can't be used right now dimmed. The ones you'll use most:

| Shortcut | What it does |
| --- | --- |
| ⌘N | New chat |
| ⇧⌘N | Start a team |
| ⌘O | Open folder |
| ⌘K | History |
| ⌃⌘S | Show or hide the sidebar |
| ⌘\ | Show or hide the side panel |
| ⇧⌘P | Command palette |
| ⌘P | Find a file by name |
| ⇧⌘F | Search text in files |
| ⌘F | Find in the open file or diff |
| ⌘S | Save the file in the editor |
| ⌘Enter | Send & next (in Step by step) |
| ⌘L | Focus the message box |
| ⌘B | Ask a side question |
| ⌘. | Stop Claude |
| ⇧⌘C | Switch between a team's canvas and chat view |
| ⌘= ⌘- ⌘0 | Zoom the canvas in, out, and fit everyone |
| ⌘] ⌘[ | Next and previous agent on the canvas |
| `j` `k` | Next and previous changed file (outside the message box) |
| `c` | Comment on the line the cursor is on (in a diff) |
| ⌘, | Settings |
| ⌘/ | Keyboard shortcuts |
