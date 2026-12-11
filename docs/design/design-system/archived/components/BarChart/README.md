# BarChart

A single-series bar chart in the Health style, always paired with a summary value above it and a SegmentedControl for the time range.

- Summary: `eyebrow` (what is measured), the value in a 36px rounded number with its unit, then the period in `subheadline` `ink-muted`.
- Bars in `data` with 3px rounded tops, 4px apart; dashed `line` gridlines at three round values; axis labels on the right in 11px `ink-muted`; month labels below.
- The y-axis may start above zero when the story is the change (prices); say so in the summary or keep gridline labels visible.
- Give the plot a `role="img"` and an `aria-label` that states the trend in words.
