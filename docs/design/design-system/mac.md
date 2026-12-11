# Mac

How Saffron & Ink sits in Lantern's Mac window. The reference boards are on the "Lantern Mac facelift" canvas (Chat and right-hand pane, Dark and Light).

## The window

- Reference size 1440 × 900. One `ground` from edge to edge; the regions are split by 0.5 px `line` hairlines, never boxed or carded.
- **Toolbar**, 48 px, across the whole window: traffic lights and the sidebar toggle on the left; a glass **capsule** in the middle with the chat's title (13 semibold), where it runs (`project · branch`, `ink-muted`) and its status in its colour with a dot (cyan Working, saffron Needs you, green Done, coral "2 tests failed"), and a 2 px cyan progress line along its bottom while Claude works; on the right a usage ring pill (the tightest limit: ring, "62%", "Claude · 5h"), then round 30 px glass buttons: the iPhone (green dot when connected), ⋯ (Inbox, Insights, Storage), Settings, and the side-pane toggle (`saffron-text` while the pane is open).
- **Sidebar**, 232 px: a glass search field and a round saffron New chat; projects as eyebrows, chats as two-line rows (title, then a status line in its colour or a quiet time) with a status dot; the open chat on `surface-raised`, 10 px radius; an "iPhone connected" pill at the foot.
- **Chat column**: content at most 720 px wide, centred; the message box at most 760 px, 20 px off the bottom.
- **Side pane**: 440 px beside a chat, up to 680 px when its content needs it (a diff, the file tree with a preview); a hairline on its left.

## Type

- Reply text 15 / 24. Your message 15 / 22 in a `surface-raised` bubble (20 20 6 20 radius), right-aligned, at most 460 px.
- Lead 19 / 27 semibold. A docked card's question 20 / 26 bold.
- Rows and pills 13–13.5; secondary lines 12–12.5; eyebrows 11 / 14, 600, 0.06 em, uppercase.
- Numbers (`rounded`, bold): a pane's one fact 34 / 36 ("7 files", "4 pages"), a failing run 54 / 54, pill numbers 12.5–13.
- Mono: diff 12.5 / 21, code preview 11.5–12 / 20, commands 15 / 22 in an approval.

## Chat

- The stream: your bubble, a step pill, Claude's words, more step pills; while working, a cyan arc pill with the live step and its step count. Finished: the summary (lead, eyebrow sections, saffron bullets, file:line chips), then the result pill, a PR pill, and a quiet "4m 12s · $0.61".
- Waiting for you: a saffron dot and "Waiting for you" at the stream's end, the capsule's status saffron, and the docked card in the message box's place.
- **Approval card**: eyebrow "Claude wants to run" (`saffron-text`) with the tool and folder on the right; the command in a mono box on `code-bg`; one line on what it does and whether others will see it; Allow (saffron, ⏎), "Always allow …" (quiet, with a menu), then on the right "Reply instead" and Deny (quiet, esc). The card has the saffron ring and halo.
- **Question card**: eyebrow "Claude asks", step bars (saffron for this one, `track` for the rest), "1 of 2"; the question; answers as 2×2 tiles on `surface-raised` with 1–4 keys, the chosen one lit and its recommendation marked "· Recommended" in `saffron-text`; "Or say it in your own words"; Skip all (quiet, left), Skip and Next (saffron, ⏎).
- **Message box**: glass, 22 px radius; the text line (15), then a row of: + (30 px round), the model pill (usage ring, "Opus 5.5", effort in grey), Permissions ("Auto" with its shield), Workflow ("Chat"), then on the right the elapsed time in cyan while working, the context ring and its %, and the round 34 px saffron Send or Stop.

## Side pane

- Tabs are a segmented capsule: the pinned ones (Changes, Files, Plan, Tests) plus the one open from the ⋯ menu; the chosen one lit; counts as small rounded badges (coral when something failed). ⌘1–9 open them in order.
- Each tab opens on its one fact, set big, then its actions, then its list.
- **Changes**: "7 files +184 −52"; a scope pill ("This chat ▾"); Ship it (saffron), Revert all (quiet), the worktree on the right; files as rows on one `surface` card (name 13.5 semibold, folder under it, NEW badge, +/− and a five-square bar); "Last turn" with its own small pill.
- **Diff**: back pill "‹ 7 files", the file and its folder, +/−, Unified | Split, previous/next with "1 / 7"; the hunks on one card; your notes inline; a bar at the foot with the notes count and "Send to Claude" in saffron.
- **Files**: search field, Files | Text, "Changed only" pill; tree (210 px) and preview side by side, each a card; "View diff +62 −18" on the preview's head.
- **Plan**: eyebrow with the workflow, "2 of 5 pages built", Map | Plan; a five-part track (built `green`, building `cyan`, planned `track`); pages as rows with a numbered or checked mark, state in its colour, gist, file chips, Revert on built pages.
- **Tests**: the failing count at 54 in coral (or the passing count in green), pills for passed, skipped and "new since last run", the run picker, "Ask Claude to fix" in saffron; failure cards (name, NEW, file:line chip, the message in mono); Passed, Skipped and Output as rows that open.
- **Artifacts**: "4 pages in this chat", This chat | Project; a two-column grid of tiles (a drawn thumbnail on `surface-raised`, title, kind and age; published ones say "on claude.ai" in `saffron-text`); the open one lit.

## Keyboard

Show the key on the button it presses: ⏎ on the saffron action, esc on the way out, 1–4 on answer tiles. Keys are small rounded chips inside the button.

## Settings and sheets

- **Settings** is one sheet over the window (960 × 760, 22 px corners, `glass-edge` and `glass-shadow` so it stands off the window, a scrim behind). Inside it is a page like any other: `ground` underneath, its pages down the left on `ground` too (search field, four groups, the open page lit), and settings as flat `surface` cards of rows. Never a grey sheet with grey-on-grey cards.
- Rows: 13 words, a hint under the label in `ink-muted` when it isn't obvious, a green switch or a select pill on the right. A heads-up is a violet `notice` chip; coral only for something that failed.
- **Dialogs** (close a chat, project notes, keyboard shortcuts) are small `surface` boxes with the same edge and shadow. They open on Cancel; the one button that loses work for good is coral, every other remove is quiet.
