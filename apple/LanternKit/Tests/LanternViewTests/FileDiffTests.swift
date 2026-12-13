import Testing
@testable import LanternView

// fileDiff.test.ts's parseUnifiedDiff and languageOf, ported.

private func shape(_ text: String) -> [String] {
    parseUnifiedDiff(text).map { "\($0.kind.rawValue) \($0.oldNo.map(String.init) ?? "-")/\($0.newNo.map(String.init) ?? "-") \($0.text)" }
}

@Suite("A file's change, read into rows")
struct FileDiffTests {
    @Test func numbersEachLineAndDropsSignsAndHeaders() {
        #expect(shape("--- a.ts\n+++ a.ts\n@@ -3,4 +3,4 @@\n one\n-two\n+TWO\n+more\n three\n") == ["gap -/- 2", "ctx 3/3 one", "del 4/- two", "add -/4 TWO", "add -/5 more", "ctx 5/6 three"])
    }

    @Test func readsAHunkWithNoCountsAndNoGapAtTheTop() {
        #expect(shape("--- a\n+++ a\n@@ -1 +1 @@\n-old\n+new\n") == ["del 1/- old", "add -/1 new"])
    }

    /// A gap says how many unchanged lines it hides, as GitHub's does: here lines 3 to 39.
    @Test func marksWhereLinesAreSkippedAndHowMany() {
        #expect(shape("--- a\n+++ a\n@@ -1,2 +1,2 @@\n-a\n+b\n same\n@@ -40,2 +40,2 @@\n x\n-y\n+z\n").filter { $0.hasPrefix("gap") } == ["gap -/- 37"])
    }

    /// A deleted file counts in the old file's lines (the new one has none).
    @Test func aDeletedFilesGapCountsTheOldLines() {
        #expect(shape("--- a\n+++ /dev/null\n@@ -5,2 +0,0 @@\n-x\n-y\n").first == "gap -/- 4")
    }

    /// The line-number columns are as wide as the longest number in the change, and never less than two digits.
    @Test func theGutterFitsTheLongestNumber() {
        #expect(gutterDigits(parseUnifiedDiff("@@ -1,2 +1,2 @@\n-a\n+b\n")) == 2)
        #expect(gutterDigits(parseUnifiedDiff("@@ -98,3 +98,4 @@\n x\n+y\n z\n w\n")) == 3)
        #expect(gutterDigits([]) == 2)
    }

    @Test func aGapIsSaidInWords() {
        #expect(gapWords(DiffRow(kind: .gap, oldNo: nil, newNo: nil, text: "1")) == "1 unchanged line")
        #expect(gapWords(DiffRow(kind: .gap, oldNo: nil, newNo: nil, text: "37")) == "37 unchanged lines")
        #expect(gapWords(DiffRow(kind: .gap, oldNo: nil, newNo: nil, text: "")) == "Unchanged lines")
    }

    @Test func readsANewFileAsAddedLinesFromOne() {
        #expect(shape("--- n.md\n+++ n.md\n@@ -0,0 +1,2 @@\n+# Hi\n+there\n") == ["add -/1 # Hi", "add -/2 there"])
    }

    @Test func keepsLinesThatBeginWithDashesOrPluses() {
        #expect(shape("--- a\n+++ a\n@@ -1,2 +1,2 @@\n--- not a header\n+++ nor this\n") == ["del 1/- -- not a header", "add -/1 ++ nor this"])
    }

    @Test func keepsBlankLinesAndDropsTheNoNewlineMarker() {
        #expect(shape("--- a\n+++ a\n@@ -1,2 +1,2 @@\n \n-x\n\\ No newline at end of file\n+y\n") == ["ctx 1/1 ", "del 2/- x", "add -/2 y"])
    }

    @Test func endsInANoteWhenCutShort() {
        #expect(parseUnifiedDiff("--- a\n+++ a\n@@ -1 +1 @@\n+x\n… (cut short: the rest is on your Mac)").last == DiffRow(kind: .note, oldNo: nil, newNo: nil, text: "… (cut short: the rest is on your Mac)"))
    }

    @Test func readsATextWithNoHunksByItsFirstCharacters() {
        #expect(shape("--- a\n+++ b\n-old\n+new\n same") == ["del -/- old", "add -/- new", "ctx -/- same"])
    }

    @Test func isEmptyForNoText() {
        #expect(parseUnifiedDiff("") == [])
    }

    @Test func keepsWordsThatAreNotADiffAsNotes() {
        #expect(shape("Nothing changed in this file.") == ["note -/- Nothing changed in this file."])
        #expect(shape("Heads up\n--- a\n+++ a\n@@ -1 +1 @@\n+x\nStray words\n+y") == ["note -/- Heads up", "add -/1 x", "note -/- Stray words", "add -/2 y"])
    }

    @Test func namesAFilesLanguageByItsExtension() {
        #expect(languageOf("/p/src/a.TSX") == "tsx")
        #expect(languageOf("/p/a.mjs") == "js")
        #expect(languageOf("/p/README.markdown") == "md")
        #expect(languageOf("/p/Makefile") == "")
        #expect(languageOf("/p/.gitignore") == "")
    }
}

@Suite("A change's lines, drawn as wide as a phone")
struct DedentTests {
    @Test func dropsTheIndentEveryLineShares() {
        #expect(dedent(["        if a {", "            b()", "        }"]) == ["if a {", "    b()", "}"])
    }

    @Test func aBlankLineNeitherCountsNorBreaks() {
        #expect(dedent(["    one", "", "  ", "    two"]) == ["one", "", "", "two"])
    }

    @Test func tabsAndSpacesShareOnlyWhatIsTheSame() {
        #expect(dedent(["\t\tx", "\t y"]) == ["\tx", " y"])
        #expect(dedent(["x", "    y"]) == ["x", "    y"])
    }

    @Test func aChangesRowsLoseTheirSharedIndentAndKeepTheRest() {
        let rows = dedentRows(parseUnifiedDiff("@@ -1,2 +1,2 @@\n-    old\n+    new\n     same\n"))
        #expect(rows.map(\.text) == ["old", "new", "same"])
        #expect(rows.map(\.oldNo) == [1, nil, 2])
    }
}
