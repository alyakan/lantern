# ResultPill

One pill per finished turn that says what it came to and opens the detail. The test result leads in its colour (green check and "312 passed", or coral × and "2 failed"), then a mid-dot, the file count, and +/− in green and coral, all numbers in the rounded face, ending in a drawn chevron. It sits on `surface`, 32 px tall, full radius. On the Mac it opens Tests (or Changes when no tests ran) in the side pane; on the phone the "What this turn did" half sheet. The consumer provides the counts and what it opens. A turn with no tests and no edits shows no pill.
