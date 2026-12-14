# Cards: the deck format

Cards is the workflow that replaced Step by step (its mode id is still `steps`). Claude writes each stage of the work as
one message, a **deck** of short flash cards; the user flips through them on the Mac or the phone, marks each card, and
sends the deck back in one message. The prompt that tells Claude this is `STEPS_PROMPT` in `src-tauri/src/args.rs`; this
file is what the Mac (`src/lib/deck.ts`) and the phone (`apple/LanternKit/Sources/LanternView/Deck.swift`) both read and
write. Keep the three in step.

## A deck message

~~~
# Plan deck — Phone reconnect after sleep
## Card 1 — Socket keeps its pairing
Reopening a socket reuses the pairing instead of asking for a new one.
Files: `mobile/src/link/socket.ts:40`, `mobile/src/link/pairing.ts`
```ts
reopen({ keepPairing: true })
```
### Why
A fresh pairing would make you scan the code again after every sleep. …
## Card 2 — Check the link on wake (changed)
…
## Check 1 — The app wakes and the ping gets no answer. What does the phone do?
A. Waits for the keep-alive timer
B. Opens a fresh socket, same pairing (right)
C. Asks you to pair again
### Why
The pairing is kept, so …
~~~

Reading rules (both sides):

- **Heading**: the first non-blank line is `# <Name> deck — <title>`. The dash may be `—`, `–`, `-` or `:`. `<Name>` is
  one or two words (Plan, Built, Findings, Hypotheses, Evidence, Fix, Design); match it case-insensitively. A Built deck's
  title may be `Step N of M, <step>` (one card, when the user builds a card after each step).
- **Cards**: every line `## Card N — <title>` or `## Check N — <question>` starts a section (same dash rule). Anything
  between the heading and the first card is the deck's lead-in (show it small, or not at all).
- A title ending in ` (changed)` is a card Claude rewrote after the user asked for a change: drop the suffix from the
  title and show a "Changed" tag.
- **Front and back**: a section's lines up to a line `### Why` (any case; `### Back` too) are its front, the rest its
  back (markdown). A card without `### Why` has no back.
- **Gist**: the first non-blank line of the front that isn't a meta line, a fence or a list item is the gist (one
  sentence, shown under the title). The rest of the front, minus the gist and the meta lines, is the front's body
  (markdown: a code fence, a diff, a short list, a mermaid or architecture block).
- **Meta lines** (any of the front's lines, any case, optional `**` around the label):
  - `Files: <a>, <b>`: paths, usually in backticks, possibly with `:line`. Split on commas, strip backticks and spaces.
  - `Severity: blocker|should-fix|nit`: makes the card a finding or a concern (answered Agree / Reject).
  - `Covers: <node id>, <node id>`: Design's map nodes the card is about.
  - `Base: <branch>`: a review's base branch (Review's first card).
- **Checks** (Explain as you go): a `## Check N` section's front holds its answers, lines `A. text` / `B) text` (letters
  A to F). Exactly one ends with ` (right)`, which marks it and is dropped from the text. The back is the explanation,
  shown once the user picks.
- **Architecture**: a ```architecture fence in a card's front is a Design map (Design deck, card 1). The Mac's Map tab draws
  the latest one in the chat.

Other one-message headings stay pages, as before: `# Switch to <Flavour> — …`, `# Done — …`, `# Summary — …`,
`# Overview — …` (a map brought up to date). Old chats written in Step by step's page headings keep reading as pages.

## Marks

A card's mark is one of:

- **Got it** (any card without a Severity)
- **Change**, with a note (any card without a Severity)
- **Agree** / **Reject** (a card with a Severity: findings and concerns)
- a check's pick (a letter), right or wrong

Marks are a draft held on the device that shows the deck (like an unsent message) until the deck is sent. A deck is
answered once a later user message starts with `Deck answers`; read its marks back from that message to show them.

## The answers message

Sent as one user message, the same from the Mac and the phone:

```
Deck answers — Plan deck
Card 1: Got it.
Card 2: Change: Also cover a Mac that falls asleep first.
Card 3: Agree.
Card 4: Reject.
Check 1: picked B (right).
Then: lock the plan and build straight through.
<an optional note of the user's own, after a blank line>
```

- One line per card and check, in order; every card must be marked before the deck can be sent.
- A Change note is kept on one line (newlines become spaces) and ends with a full stop.
- `Then:` only on a **Plan deck** with no Change: `Then: lock the plan and build straight through.` or
  `Then: lock the plan and build, a card after each step.` (the user's pick at the end of the deck; straight through is
  the default).
- Reading it back: `^Card (\d+): (Got it|Agree|Reject|Change: (.*))\.?$` and `^Check (\d+): picked ([A-F])`.

## Asking about a card

`About card N — <card title>: <question>` (or `About check N — …`). Claude answers with no heading; the reply is shown on
the back of that card under "You asked", with the question. It doesn't change the deck or the marks.
