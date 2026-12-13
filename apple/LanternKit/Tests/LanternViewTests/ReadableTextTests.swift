import LanternView
import Testing

@Suite("A message's words to select")
struct ReadableTextTests {
    @Test func dropsTheMarksAndKeepsTheWords() {
        #expect(readableText("# Done\n\nThe **list** is in `HomeView`, see [the PR](https://github.com/a/b/pull/1).")
            == "Done\n\nThe list is in HomeView, see the PR.")
    }

    @Test func keepsAListsMarkersAndDepth() {
        #expect(readableText("- one\n- two\n  - deeper\n\n1. first\n2. second") == "• one\n• two\n  ◦ deeper\n\n1. first\n2. second")
    }

    @Test func keepsCodeAsItIsWithoutItsFence() {
        #expect(readableText("Run:\n\n```bash\nnpm test\nnpm run lint\n```") == "Run:\n\nnpm test\nnpm run lint")
    }

    @Test func setsATablesCellsApartByTabs() {
        #expect(readableText("| A | B |\n|---|---|\n| 1 | **2** |") == "A\tB\n1\t2")
    }

    @Test func leavesPlainWordsAlone() {
        #expect(readableText("Just words.") == "Just words.")
        #expect(readableText("") == "")
    }
}
