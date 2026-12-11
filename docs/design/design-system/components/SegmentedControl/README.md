# SegmentedControl

A capsule of two to five mutually exclusive options: the Mac's side-pane tabs, Chats and Timeline in the sidebar, Today / Week / Month in Insights.

- 36px tall on the phone (28px buttons in a 32px track on the Mac). Track is `fill-tertiary`.
- The chosen segment is lit: `saffron-soft` fill, a 1.5px `saffron` edge, its label bold in `lit-ink`. Every other segment keeps a transparent 1.5px edge, so choosing one moves nothing. The grey raised segment of plain iOS is not used.
- Labels are 13, one or two words. A count rides beside a label as a small rounded badge (coral when something failed).
- Mark the chosen button with `aria-pressed="true"` (or `aria-selected` in a tablist).
- Not for moving between the phone's main screens; use the TabBar.
