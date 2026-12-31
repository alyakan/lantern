# Lantern for Claude Code

[![Tests and build](https://github.com/alyakan/lantern/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/alyakan/lantern/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/alyakan/lantern)](https://github.com/alyakan/lantern/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

A Mac app for the `claude` CLI you already have: see what Claude is doing as cards and diffs, and steer it one reviewable step at a time. **[See all features →](docs/FEATURES.md)**

![A Lantern chat: tool calls as cards, the edit as a diff, and the file open in the side panel](docs/images/chat-cards.png)

## What it does

| | |
| --- | --- |
| **The Desk: every chat at a glance** | One board for all your projects: what needs you now (with Allow and Deny right there), each project's chats, branch, release and to-dos, and Your work: where each of your pull requests and unpushed branches stands, as colour-coded nodes from Local to Release, with the next step a click away. The sidebar's Timeline lists what happened in every chat as it happened, unread answers marked. Ask across projects how something stands, or say what to do and it goes to the right chat. |
| **On your phone** | An iPhone and iPad app pairs with your Mac (on your Wi-Fi, or anywhere over Tailscale): your chats, Claude's questions to swipe to allow, messages, a lock-screen card of what is working, and notifications when a chat needs you. See [docs/MOBILE.md](docs/MOBILE.md). |
| **A chat you can read** | Every tool call is a card, edits and new files are diffs, and Allow / Deny prompts show up in the conversation instead of scrolling past. Where seeing beats reading, Claude can draw a small live view in its reply (a chart, a slider to try), sealed off from Lantern, the network and your files. |
| **Step by step** | Claude works one page at a time and stops after each. Build, review a pull request page by page (one file, or a group of related mechanical files, per page), debug from evidence, or review a design as a map. You approve a page, ask about it, or change it. |
| **Teams on a canvas** | A Lead splits the work between agents, each in its own git worktree and branch. They float on a canvas you can pan and zoom, and you decide which branches merge. Each thread is a full chat that owns one area of the work, named after it; reviews and tests run as short-lived subagents, not threads. A thread that finished and went to sleep gives back its build output (only what was compiled: never your files, and nothing that would have to be downloaded again), and its row says how much. A simulator it had to create goes too: Lantern deletes the ones named `Lantern temp` with that thread's mark, and never touches any other. Once its branch is merged into the remote's default branch, the row offers to remove the worktree too, naming everything in it that isn't in git and Xcode's build folders for it, which go too; the branch stays. |
| **A side panel for the rest** | Changes, Files, Plan, Tests, Checks, Network, Dashboard, Artifacts and Todos sit beside the chat: every diff, an editor, the plan or map, test results, pull request checks, a phone's API traffic (Lantern captures it itself, through a Wi-Fi proxy or a WireGuard tunnel that also catches apps which ignore the proxy), a project's own admin forms, the pages Claude makes to show you something (maps, flows, charts), sandboxed with no network, and your own to-do list for the project, with due dates that remind you on the Mac and your phone. Pin the ones you use; the rest are in a ⋯ menu. |
| **Free up disk space and see what uses your RAM** | The Storage button in the title bar opens a panel with a Disk tab, which scans your Mac for what can be cleared (git worktrees, stale projects, build output, caches, simulators, what is left in /tmp, the Trash), a port of [Sweep](https://github.com/alyakan/sweep-my-mac)'s scanners that checks git first: a worktree or project with unsaved work in it is shown but can't be deleted. Claude can run the scan and tick what it thinks is safe, with a reason each; only you press Delete, and every item is checked again just before it goes. Its Memory tab shows what your RAM is used by, app by app, read-only. |
| **Heavy jobs take turns** | Xcode, Gradle and Cargo builds and tests, and simulator boots, that your chats start take turns: one at a time on a Mac with 16 GB or less (two up to 32 GB, more above), first come, first served, so the Mac stays usable. A chat waiting its turn says so. Nothing waits for good. In an Auto chat, a command that names the tool can wait up to five minutes before it starts, and that wait doesn't count against its time limit. Anywhere else (an Ask or Cards chat, which may still have a permission card to show you, or a build that a script starts) the command has started, so waiting does use its time: there a chat's jobs wait 45 seconds in all per ten minutes, and after that start at once at a lower priority. So chats that ask wait their turn much less. A job stops holding up other chats after 15 minutes. Only Claude chats are covered, not Codex or Gemini ones. It works by putting small stand-ins first on the chat's PATH, so a tool run by its full path, or from inside a login shell, is not held. What a held tool starts is part of its job, with your PATH as it was, so a build started by a command that isn't held itself (`cargo run`, `cargo xtask`) isn't queued. While it is on, a variable starting with `DYLD_` set for one of these tools doesn't reach it. Settings ▸ General ▸ Heavy jobs take turns switches it off. |
| **Jobs outside Lantern take turns too** | Off unless you switch it on (Settings ▸ General). Claude Code chats in the Claude app or a terminal, and jobs on a self-hosted GitHub runner on this Mac, wait in the same line as Lantern's chats, and Lantern's chats wait for them. Switching it on changes files of yours, and Settings lists them: two hooks in `~/.claude/settings.json`. Runners stay as they are until you tick them there, one by one, which adds one `BASH_ENV` line to that runner's `.env`. Unticking, or switching it off, takes out exactly what was added. A settings file that can't be read as JSON is left as it is. Claude Code chats already open join once restarted. A runner reads its `.env` when it starts, so restart it (`./svc.sh stop`, `./svc.sh start`). Only a runner's `bash` run steps are covered (not `sh` or `zsh` ones, or an action that starts a tool itself), and a Claude Code that uses another config folder isn't. A runner's job waits as a chat's does: 45 seconds in all per ten minutes, then it runs at a lower priority, which can make a release build slower but never fails it. With Lantern closed or deleted, what was added does nothing. |
| **In your menu bar** | A lantern in the Mac's menu bar with a live readout (memory used, disk free) that turns amber or red when either runs low. Click it for a small panel in your theme: memory and the apps using it, disk space, your open chats (what needs you first) and a box to start a new chat in any project. Settings ▸ General ▸ Menu bar turns it off, keeps just the lantern, or shows it all, and picks what each part shows. |
| **Yours to set up** | **Ask** or **Auto** permissions, a **Models** preset per chat (who does the work), a sidebar of every project, History for past chats, and a command palette for all of it. |

## Install and get started

Lantern needs macOS and [Claude Code](https://docs.claude.com/en/docs/claude-code), installed and logged in. Lantern runs your `claude` CLI and never handles authentication itself.

1. Download the latest `.dmg` from [Releases](../../releases), open it and drag Lantern to Applications. The app is signed and notarized by Apple, so it opens like any other Mac app.
2. Open Lantern. It finds `claude` by itself and checks it's signed in; if it isn't, it says how to fix that.
3. Open a folder (⌘O, or pick a recent project). You land on a start screen: say what you're after, or pick **Build**, **Review a PR**, **Debug**, **Design** or **Start a team**.

Lantern updates itself: when a new release is out, "Update ready" appears under the chat box.

## More

- [All the features, with screenshots](docs/FEATURES.md)
- [Building from source](#build-from-source)
- [Contributing](CONTRIBUTING.md)
- [License](LICENSE): MIT. The phone app in [`apple/`](apple/LICENSE) (native SwiftUI) is source-available under the [PolyForm Noncommercial License 1.0.0](https://polyformproject.org/licenses/noncommercial/1.0.0): free to read, run, change and share for non-commercial use; commercial use needs permission. Lantern is an independent project and is not affiliated with or endorsed by Anthropic.

## Build from source

Requires Node 20.19 or newer (see `.nvmrc`) and a stable Rust toolchain.

    npm install
    npm run tauri dev

To build the app bundle:

    npm run tauri build -- --bundles app

Tests: `npm test` and `cargo test --manifest-path src-tauri/Cargo.toml`. Manual checks before a release are in [docs/SMOKE_TEST.md](docs/SMOKE_TEST.md).
