# Saffron & Ink

Lantern's look, on the Mac and on the phone: saffron on ink, a few colours that each mean one thing, and screens where one thing is the headline. It began as the Rayak explorations (Rayak keeps its own system now) and is Lantern's from December 2026. It has two themes, Dark and Light, and nothing else: Lantern's older theme presets are not part of it.

The platform rules live in their own sections: **Mac** (`mac.md`) and **Phone** (`phone.md`). This page is what both share.

## Principles

- **One big thing.** A screen or a pane is about one fact: the turn's lead line, "7 files", "2 failed", "2 of 5 pages built". Set it big (the rounded face for numbers), and let everything else be smaller and quieter.
- **Pills, not sentences.** Small facts are pills: a turn's result ("✓ 312 passed · 7 files +184 −52"), a step group ("Read 6 files · edited 2"), a file:line. Never a big number card for a small fact.
- **Detail behind a tap.** A pill opens its detail: on the phone a half sheet, on the Mac the matching side-pane tab (Tests, Changes, the diff at that line). The stream stays short.
- **Native, not themed.** Follow the platform: iOS 26 structure on the phone (large titles, floating glass tab bar, round glass nav buttons, sheets), macOS on the Mac (traffic lights, a toolbar capsule, keyboard hints on what Return and Escape do). Don't reinvent controls.
- **Dark first, Light an equal.** Dark is a pure black ground with grey cards; Light is a white ground with warm paper cards. Both come from the same tokens; nothing is designed for one only.

## What the colours mean

Each colour means one thing in every place it appears. Pair it with a word, a mark or a number, never colour alone.

- **Saffron: yours.** The one thing to press or answer (Send, Allow, Next, Ship it, Ask Claude to fix, New chat), what you chose (the lit state, below), your own notes in a diff, and a chat that needs you. `saffron` is a fill; on it, words are `on-saffron`, never white. Where saffron is words or a mark, use `saffron-text` (deep ochre in Light).
- **Cyan: working.** A chat that is running, the step in progress, a building page, the progress line under the toolbar capsule, the elapsed time.
- **Green: passed, added, done.** Tests that passed, added lines, an allowed action, a built page. `done` (a darker green) is a finished stage on a track, so the current stage, in its own colour, still stands out.
- **Coral: failed, removed, critical.** Failing tests, removed lines, a denied action, a limit nearly used up, and the one button that loses work for good (Close and delete with uncommitted files). Nothing else is coral: an ordinary remove (a preset, a project from the sidebar) is a quiet button or menu row, asked once with Cancel first.
- **Violet: a heads-up.** Something worth knowing that is not an error: an advisor weaker than the main model, a setting that will surprise you. `notice` words on `notice-soft`, always with words, never on a button.
- **Greys: everything else.** `ink`, `ink-muted`, `ink-faint`. Most of a screen is ink and grey; colour is the exception that tells you something.

## The lit state

What you chose is **lit**: `saffron-soft` fill, a 1.5 px `saffron` edge, its words bold (`lit-ink` in Dark, `ink` in Light). It is the same everywhere: a chosen segment, a chosen answer tile, a chosen tile in a picker, the chosen file in a tree when it needs to stand out. Every unchosen item keeps the edge's room (a transparent 1.5 px edge), so lighting one moves nothing. The grey raised segment of plain iOS is not used.

## Surfaces

- `ground` → `surface` (cards, grouped lists, docked cards, file lists) → `surface-raised` (things on a card: an answer tile, a selected row, a chip, a hunk header).
- Hairlines are `line` at 0.5 px. Regions of a window are split by hairlines, not boxed.
- Cards are flat: no shadow, no glass, no left-border stripe. The one exception is a card waiting for you (an approval), which carries a 1 px `saffron` ring and a 4 px `saffron-soft` halo.
- Glass (`glass-fill` + `glass-blur` + `glass-edge` + `glass-shadow`, always together) is only for chrome that floats over content: the phone's tab bar and nav buttons, the message box, the Mac's toolbar capsule and toolbar buttons, search fields.

## Type

One system family in three cuts: `sans` for words, `rounded` for numbers, `mono` for code and paths. Each platform has its own sizes (the Mac reads closer, the phone at arm's length); see `mac.md` and `phone.md`. Shared rules:

- A turn's summary opens with a **lead**: one sentence, semibold, a size above the reply text.
- Section labels are **eyebrows**: small, uppercase, `ink-muted`, or `saffron-text` when the section is asking you something ("Claude asks", "Claude wants to run").
- Numbers that matter are in `rounded` bold: counts, +/−, percentages, timings.
- Code, paths and commands are `mono`; inline code is a `code` chip (`surface-raised`, 5 px radius).

## Shape and spacing

- 4 px base. Radii: `radius-sm` 12 (tiles, code boxes), `radius-md` 18 (cards in a pane, file lists), `radius-lg` 24 (docked cards, grouped lists), `radius-xl` 40 (phone sheets), `radius-full` for anything you press that floats and for pills.
- Touch targets are 44 pt on the phone; click targets at least 28 px on the Mac.

## Shared patterns

- **Step pill.** A turn's tool work folds into one pill: a green check (done) or a cyan arc (running), a short phrase ("Read 6 files · searched 3 times", "Running the tests · 9 steps"), a chevron. It opens the steps.
- **Result pill.** One per finished turn: the test result first in its colour ("✓ 312 passed" or "✕ 2 failed"), then files and +/−. It opens Tests or Changes.
- **Summary.** Lead line, then eyebrow sections ("What changed", "Not done") of saffron-dot bullets with a bold lead-in, inline code chips and file:line chips that open the diff; long summaries fold to "N more sections".
- **Docked card.** When Claude needs you (an approval, a question), the card takes the message box's place at the bottom, with the action in saffron and the way out quiet. A question shows step bars, the question large, answers as 2×2 tiles (or rows, a setting on the phone), a row for your own words, Skip and Next.
- **Message box.** A glass capsule with the + inside, the model pill (with its usage ring), Permissions and Workflow pills, the context ring, and a round saffron Send (or Stop while working).
- **Status dot.** 7–8 px: cyan working, saffron needs you, green done and unseen, none for quiet.
- **Diff.** Added lines on `diff-add-bg` with a green +, removed on `diff-del-bg` with a coral −, hunk headers on `surface-raised`, your note inline on `saffron-soft`.

## Iconography

Drawn line glyphs (1.5–2 px strokes, round caps) in `currentColor`; filled circles for status marks (check on green, × on coral). Chevrons are drawn, never ‹ › characters, and sized to the text beside them. No emoji.

## Voice

Plain, short and specific. Lead with the number and what it is ("2 failed", "7 files +184 −52", "62% · Claude 5h"). Sentence case for buttons and labels on the Mac and the phone alike. No exclamation marks, no "successfully", no emoji.

## Don't

- Don't use saffron for decoration or for anything that isn't yours to press, answer or choose.
- Don't put saffron words on a light ground; use `saffron-text`. Don't put white words on saffron.
- Don't make cards glass or give them shadows.
- Don't show a small fact as a big card; make it a pill.
- Don't add colours: the four meanings and the greys are the whole palette.
- Don't fake an iOS status bar in mockups.
