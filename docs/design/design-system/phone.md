# Phone

How Saffron & Ink sits in Lantern's iPhone and iPad app. The reference boards are on the "Lantern phone facelift" canvas.

## Structure

- Canvas 390 × 844. Screen gutter 16; sections 24 apart; floating chrome 20 in from the edges and bottom, with content scrolling under it.
- A floating glass **tab bar** (Chats, Work, Insights), the chosen tab on `glass-selected`, and a round saffron **New chat** beside it on every tab (hold to talk).
- Tab roots open with a large title. Nav buttons are round 44 pt glass buttons (back, the chat's ⋯).
- **Sheets** have a 40 radius, a glass Close pill or a swipe down, never an ✕. A half sheet holds a pill's detail (a turn's results, usage, an item of Work).
- The top of Chats carries the usage ring pill (the tightest limit); it opens the Usage sheet.

## Type

The iOS text styles, bold where they head something. The phone reads at arm's length, so the body is 16 / 21 on an iPhone and 17 / 22 on an iPad.

- Large title 34 / 41 bold; title 28 / 34; heading 22 / 28; body 16–17; small 13 / 18; tiny 11 / 14; eyebrow 13 / 18, 600, uppercase.
- In a chat: Claude's words 17 / 25, your words 17 / 24, a heading in a reply 20 / 27 bold, a summary's lead 20 / 27 semibold.
- Numbers in the rounded face; mono 13 / 19.

## Shape

Card 24, sheet 40, block 18, inner 14, tile 12, pill full. Spacing 4, 8, 12, 16, 20, 28.

## Chat

- The same stream as the Mac (step pills, summary, result pill), in a single column. A result pill opens the "What this turn did" half sheet; a file:line opens the diff.
- A chat's **sheet** (from its ⋯) holds Changes, Artifacts, Pull requests and Dashboards behind a segmented control; Changes opens on its count, then a scope menu and file rows with +/− bars; a file's diff opens in the sheet with previous/next.
- **Message box**: a glass capsule with the + inside it (it opens Camera, Photos and Code as tiles), the text, and a round saffron Send or Stop.
- **Approvals and questions** dock over the message box. Answers as 2×2 tiles or as rows (a setting: Settings › Questions); the chosen one lit; a long question scrolls with its answers; a question can minimize to one line from its grabber and comes back with what was picked kept.
- A chat's settings are rows that open menus, not stacks of segmented switches.

## Work and Insights

- Work is one page grouped "Your move", "Waiting", "Ready to ship", with project chips; each row has a seven-stage track (finished stages `done`, the current stage in its state's colour) and an inline next-step button; a PR stack is one row led by the PR that needs you, with a pill that opens a thin line per PR.
- Insights leads with its one number per card; Today / Week / Month is a segmented control with the chosen side lit.
