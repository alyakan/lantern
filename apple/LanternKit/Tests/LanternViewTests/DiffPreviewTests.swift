import Foundation
import LanternProtocol
import LanternView
import Testing

private func o(_ fields: [String: JSONValue]) -> JSONValue { .object(fields) }
private func s(_ text: String) -> JSONValue { .string(text) }
private func lines(_ p: DiffPreview, _ block: Int = 0) -> [String] { p.blocks[block].lines.map { "\($0.sign.rawValue)\($0.text)" } }

@Suite("The change a prompt asks to make")
struct DiffPreviewTests {
    @Test func anEditIsRemovedThenAddedWithContextFromTheSharedStartAndEnd() throws {
        let p = try #require(diffPreviewOf("Edit", o(["file_path": s("/x"), "old_string": s("a\nb\nc\nd\ne\nf"), "new_string": s("a\nb\nc\nX\nY\ne\nf")])))
        #expect(p.kind == .change)
        #expect(p.blocks.count == 1)
        #expect(lines(p) == [" b", " c", "-d", "+X", "+Y", " e", " f"])
        #expect(p.added == 2)
        #expect(p.removed == 1)
        #expect(countsOf(p) == "+2 −1")
    }

    @Test func somethingThatIsNotAChangeHasNone() {
        #expect(diffPreviewOf("Bash", o(["command": s("ls")])) == nil)
        #expect(diffPreviewOf("Edit", o(["old_string": s("a"), "new_string": s("a")])) == nil)
        #expect(diffPreviewOf("Edit", o(["old_string": .number(4), "new_string": s("a")])) == nil)
        #expect(diffPreviewOf("Edit", nil) == nil)
        #expect(diffPreviewOf("Write", o(["content": s("")])) == nil)
        #expect(diffPreviewOf("MultiEdit", o(["edits": s("no")])) == nil)
    }

    @Test func aWriteIsAllNewLines() throws {
        let p = try #require(diffPreviewOf("Write", o(["file_path": s("/x"), "content": s("one\ntwo\n")])))
        #expect(p.kind == .new)
        #expect(lines(p) == ["+one", "+two"])
        #expect(p.added == 2)
        #expect(countsOf(p) == "+2")
    }

    @Test func aNotebookCellIsNewLinesToo() throws {
        let p = try #require(diffPreviewOf("NotebookEdit", o(["new_source": s("x = 1")])))
        #expect(lines(p) == ["+x = 1"])
    }

    @Test func eachEditOfAMultiEditIsTitledByItsPlaceAndMalformedOnesAreSkipped() throws {
        let p = try #require(diffPreviewOf("MultiEdit", o(["edits": .array([o(["old_string": s("a"), "new_string": s("b")]), o(["nope": .number(1)]), o(["old_string": s("c"), "new_string": s("d")])])])))
        #expect(p.blocks.map(\.title) == ["Edit 1 of 3", "Edit 3 of 3"])
        #expect(p.added == 2)
        #expect(p.removed == 2)
    }

    @Test func atMostMaxEditsAreRead() throws {
        let edits = (0 ..< previewMaxEdits + 5).map { o(["old_string": s("o\($0)"), "new_string": s("n\($0)")]) }
        let p = try #require(diffPreviewOf("MultiEdit", o(["edits": .array(edits)])))
        #expect(p.blocks.count == previewMaxEdits)
        #expect(p.blocks.last?.title == "Edit \(previewMaxEdits) of \(previewMaxEdits)+")
    }

    @Test func atMostMaxLinesAreKeptButAllAreCounted() throws {
        let content = (0 ..< previewMaxLines + 30).map { "line \($0)" }.joined(separator: "\n")
        let p = try #require(diffPreviewOf("Write", o(["content": s(content)])))
        #expect(p.blocks[0].lines.count == previewMaxLines)
        #expect(p.hidden == 30)
        #expect(p.added == previewMaxLines + 30)
    }

    @Test func aLongLineIsCut() throws {
        let p = try #require(diffPreviewOf("Write", o(["content": s(String(repeating: "x", count: previewMaxLineChars + 50))])))
        #expect(p.blocks[0].lines[0].text == String(repeating: "x", count: previewMaxLineChars) + "…")
    }

    @Test func charactersThatCantBeSeenShowTheirCode() throws {
        let p = try #require(diffPreviewOf("Write", o(["content": s("if (a\u{202E}) {\u{200B}}")])))
        #expect(p.blocks[0].lines[0].text == "if (a⟦U+202E⟧) {⟦U+200B⟧}")
    }

    @Test func crLfReadsAsOneBreak() throws {
        let p = try #require(diffPreviewOf("Write", o(["content": s("a\r\nb")])))
        #expect(lines(p) == ["+a", "+b"])
    }
}

@Suite("A change the Mac cut short")
struct CutPreviewTests {
    @Test func isPartialWithoutTheMarkerInItsLines() throws {
        let p = try #require(diffPreviewOf("Edit", o(["old_string": s("a\nb" + previewCut), "new_string": s("a\nc" + previewCut)])))
        #expect(p.partial)
        #expect(lines(p) == [" a", "-b", "+c"])
    }

    @Test func isShownWhenBothWereCutToTheSameStart() throws {
        let p = try #require(diffPreviewOf("Edit", o(["old_string": s("same" + previewCut), "new_string": s("same" + previewCut)])))
        #expect(p.partial)
        #expect(p.added + p.removed == 0)
    }

    @Test func aWriteCutShortAndAMultiEditWithTooManyOrAnUnreadableEditArePartial() {
        #expect(diffPreviewOf("Write", o(["content": s("x" + previewCut)]))?.partial == true)
        #expect(diffPreviewOf("Write", o(["content": s("x")]))?.partial == false)
        let many = (0 ... previewMaxEdits).map { o(["old_string": s("o\($0)"), "new_string": s("n\($0)")]) }
        #expect(diffPreviewOf("MultiEdit", o(["edits": .array(many)]))?.partial == true)
        #expect(diffPreviewOf("MultiEdit", o(["edits": .array([o(["old_string": s("a"), "new_string": s("b")]), o(["bad": .number(1)])])]))?.partial == true)
        #expect(diffPreviewOf("MultiEdit", o(["edits": .array([o(["old_string": s("a"), "new_string": s("b")])])]))?.partial == false)
    }

    @Test func theMarkerIsTheOneTheMacAppends() throws {
        let rust = try String(contentsOfFile: #filePath.components(separatedBy: "/apple/")[0] + "/src-tauri/src/remote/protocol.rs", encoding: .utf8)
        #expect(rust.contains("pub const CUT: &str = \"\\n… (cut short: the rest is on your Mac)\";"))
        #expect(previewCut == "\n" + cutWords)
    }
}

@Suite("An edit that replaces every place")
struct ReplaceAllPreviewTests {
    @Test func saysSo() {
        #expect(diffPreviewOf("Edit", o(["old_string": s("a"), "new_string": s("b"), "replace_all": .bool(true)]))?.replaceAll == true)
        #expect(diffPreviewOf("Edit", o(["old_string": s("a"), "new_string": s("b")]))?.replaceAll == false)
        #expect(diffPreviewOf("MultiEdit", o(["edits": .array([o(["old_string": s("a"), "new_string": s("b")]), o(["old_string": s("c"), "new_string": s("d"), "replace_all": .bool(true)])])]))?.replaceAll == true)
    }
}

@Suite("Whether a change can be read whole in the chat")
struct FitsInlineTests {
    private func write(_ n: Int) -> DiffPreview { diffPreviewOf("Write", o(["content": s((0 ..< n).map { "l\($0)" }.joined(separator: "\n"))]))! }

    @Test func aShortWholeChangeFits() {
        #expect(fitsInline(diffPreviewOf("Edit", o(["old_string": s("a"), "new_string": s("b")]))!))
        #expect(fitsInline(write(previewInlineLines)))
    }

    @Test func aLongOneACutOneAndAReplaceAllDont() {
        #expect(!fitsInline(write(previewInlineLines + 1)))
        #expect(!fitsInline(diffPreviewOf("Write", o(["content": s("x" + previewCut)]))!))
        #expect(!fitsInline(diffPreviewOf("Edit", o(["old_string": s("a"), "new_string": s("b"), "replace_all": .bool(true)]))!))
    }
}

@Suite("One replacement")
struct EditBlockTests {
    @Test func aPureAdditionAndAPureRemoval() {
        #expect(editBlock("", "new").added == 1)
        #expect(editBlock("old", "").removed == 1)
    }
}
