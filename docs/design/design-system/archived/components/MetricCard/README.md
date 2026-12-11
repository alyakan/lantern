# MetricCard

A tappable `surface` card that leads with one number, styled after Health's pinned cards.

- Header row: a small filled glyph and the subject in 15/600 `saffron-text` on the left; the freshness ("2h ago") and a chevron in `ink-muted` on the right.
- Body: an `eyebrow` saying what the number is, then the value in `metric-large` with its unit in 17/600 `ink-muted`.
- Optional trailing sparkline: seven 6px bars in `fill-quiet`, the latest in `data`. When the card is about a change, colour the latest bar and add a Badge (`green` down, `coral` up).
- Cards stack `space-3` apart and are never glass.
