# TabBar

The app's main navigation: a floating glass capsule of up to four tabs, with search as a separate round glass button to its right.

- Sits `space-5` (20px) from the left, right and bottom edges; content scrolls underneath it.
- 278 × 62 capsule plus a 62px search circle, 10px apart (on a 390-wide screen).
- Each tab is a filled 24px glyph over a `tab-label`. The selected tab gets a `glass-selected` pill and `saffron-text`.
- When search is tapped, the bar collapses to one round button on the left (showing the last tab's icon) and the search field takes the rest of the width, as in the second row of the preview.
- Never more than four tabs. Creating does not get a tab: in Lantern a round saffron New chat button sits beside the bar on every tab.

The consumer provides the icons and labels. In the real app this is the native iOS 26 tab bar with a search-role tab.
