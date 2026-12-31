# Lantern's design files

The Saffron & Ink look for the Mac and the phone, kept here so it doesn't live in only one claude.ai account.

- `canvas/` is the **Mac facelift canvas** (a claude.ai Design artifact): `canvas.json` lays out the boards, each `*.dc.html` is a board, `sai.css` holds the shared colours and looks, and `ds/saffron-ink/tokens.json` is a copy of the design system's tokens.
- `design-system/` is the **Saffron & Ink design system** (a claude.ai Design System artifact): `README.md` (what the colours mean, the lit state, shared rules), `mac.md`, `phone.md`, `tokens.json`, the component cards in `components/`, and Rayak's old cards in `archived/`.
- `copies.json` lists the copy of each in every claude.ai account.

## One copy per account, these files in between

Each account (company and personal) has its own copy of the canvas and of the design system. These files are the truth; the copies are published from them. That way, whichever account has credits left, its copy is current.

When you switch accounts, ask Claude in a chat signed in to the account you're switching to: **"Sync the design canvas."** Claude then:

1. Reads that account's copies (links in `copies.json`). If a copy holds edits these files don't have (made on claude.ai), it brings them here first.
2. Publishes these files to that account's copies, making them from the Design and Design System types if the account has none yet, and writes their links into `copies.json`.
3. Points that copy's `canvas.json` at the same account's design system (the `designSystems` entry), so each canvas links the design system it can open.
4. Commits the changed files here.

After design work, the same ask brings the files here up to date with what was published.

## Rules for editing

- Change the files here, then publish; or change the copy on claude.ai, then sync. Don't edit both copies at once.
- A board's light version (`*Light.dc.html`) only wraps the dark board with `theme="light"`; change the dark board.
- `canvas.json`'s `designSystems` entry is per account: the file here keeps the company link, and a sync sets each copy's own.
