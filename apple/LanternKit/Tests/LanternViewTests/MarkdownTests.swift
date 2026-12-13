import Foundation
import Testing
@testable import LanternView

// "the little markdown" of view.test.ts and the streaming cuts of timeline.test.ts, ported.

private func kinds(_ blocks: [Block]) -> [String] { blocks.map(\.kind.rawValue) }

private func table(_ b: Block?) -> TableBlock? { if case let .table(t) = b { t } else { nil } }
private func list(_ b: Block?) -> ListBlock? { if case let .list(l) = b { l } else { nil } }

@Suite("The little markdown")
struct MarkdownTests {
    @Test func readsCodeBoldItalicAndLinksAndLeavesUnmatchedMarks() {
        #expect(parseInline("run `npm test` **now** and *then* see [docs](https://a.b/c)") == [
            .text("run "), .code("npm test"), .text(" "), .bold("now"), .text(" and "), .italic("then"), .text(" see "), .link("docs", url: "https://a.b/c"),
        ])
        #expect(parseInline("2 * 3 = 6 and snake_case_name") == [.text("2 * 3 = 6 and snake_case_name")])
        #expect(parseInline("a `b") == [.text("a `b")])
        #expect(parseInline("[x](javascript:alert(1))") == [.text("[x](javascript:alert(1))")])
    }

    @Test func readsHeadingsParagraphsListsQuotesAndCode() {
        let blocks = parseMarkdown("## Plan\nfirst line\nsecond line\n\n- one\n- **two**\n\n1. a\n2. b\n\n> quoted\n> more\n\n```ts\nconst x = 1;\n\nconst y = 2;\n```\nafter")
        #expect(kinds(blocks) == ["heading", "paragraph", "list", "list", "quote", "code", "paragraph"])
        #expect(blocks[1] == .paragraph([.text("first line second line")]))
        #expect(list(blocks[2])?.ordered == false)
        #expect(list(blocks[2])?.items == [[.text("one")], [.bold("two")]])
        #expect(list(blocks[3])?.ordered == true)
        #expect(blocks[5] == .code(CodeBlock(lang: "ts", text: "const x = 1;\n\nconst y = 2;")))
    }

    @Test func readsATableWithAlignmentAndMarks() throws {
        let t = try #require(table(parseMarkdown("| Name | Count | Note |\n|:--|--:|:-:|\n| `npm test` | **412** | passed |\n| lint | 0 | ok |").first))
        #expect(t.align == [.left, .right, .center])
        #expect(t.head.map(plainText) == ["Name", "Count", "Note"])
        #expect(t.rows.count == 2)
        #expect(t.rows[0][0] == [.code("npm test")])
        #expect(t.rows[0][1] == [.bold("412")])
        #expect(t.rows[1].map(plainText) == ["lint", "0", "ok"])
    }

    @Test func readsATableWithoutOuterBarsAndKeepsCodeAndEscapedBars() throws {
        let t = try #require(table(parseMarkdown("a | b\n-- | --\n`x | y` | 1 \\| 2").first))
        #expect(t.head.map(plainText) == ["a", "b"])
        #expect(t.rows[0].map(plainText) == ["x | y", "1 | 2"])
    }

    @Test func padsAShortRowAndDropsExtraCells() throws {
        let t = try #require(table(parseMarkdown("| a | b | c |\n|---|---|---|\n| 1 |\n| 1 | 2 | 3 | 4 |").first))
        #expect(t.rows[0].map(plainText) == ["1", "", ""])
        #expect(t.rows[1].map(plainText) == ["1", "2", "3"])
    }

    @Test func aTableWaitsForItsDashes() {
        #expect(kinds(parseMarkdown("| a | b |")) == ["paragraph"])
        #expect(!kinds(parseMarkdown("| a | b |\n|---|")).contains("table"))
        #expect(kinds(parseMarkdown("| a |\n|---|\n| 1 |\n\nafter it")) == ["table", "paragraph"])
        #expect(kinds(parseMarkdown("| a |\n|---|")) == ["table"])
    }

    @Test func readsARuleAndKeepsADashListAList() {
        #expect(kinds(parseMarkdown("before\n\n---\n\nafter")) == ["paragraph", "rule", "paragraph"])
        #expect(kinds(parseMarkdown("***")) == ["rule"])
        #expect(kinds(parseMarkdown("- one\n- two")) == ["list"])
    }

    @Test func readsNestedListsWithDepthAndMarks() throws {
        let l = try #require(list(parseMarkdown("1. first\n   - inner a\n   - inner b\n     - deeper\n2. second").first))
        #expect(l.meta.map(\.depth) == [0, 1, 1, 2, 0])
        #expect(l.meta.map(\.marker) == ["1.", "◦", "◦", "▪", "2."])
        #expect(l.items.map(plainText) == ["first", "inner a", "inner b", "deeper", "second"])
    }

    @Test func keepsALooseNumberedListOneList() throws {
        let blocks = parseMarkdown("1. one\n\n2. two\n\n3. three")
        #expect(blocks.count == 1)
        #expect(list(blocks.first)?.meta.map(\.marker) == ["1.", "2.", "3."])
    }

    @Test func goesOnWithAnIndentedLineAndEndsAtPlainText() {
        let blocks = parseMarkdown("- first item\n  carries on here\n- second\nplain text")
        #expect(kinds(blocks) == ["list", "paragraph"])
        #expect(list(blocks.first)?.items.first.map(plainText) == "first item carries on here")
    }

    @Test func readsTaskBoxes() throws {
        let l = try #require(list(parseMarkdown("- [ ] write it\n- [x] test it\n- [X] ship it\n- plain").first))
        #expect(l.meta.map(\.checked) == [false, true, true, nil])
        #expect(l.items.map(plainText) == ["write it", "test it", "ship it", "plain"])
    }

    @Test func startsAnotherListWhenTheKindChanges() {
        #expect(kinds(parseMarkdown("- a\n\n1. b")) == ["list", "list"])
    }

    @Test func readsALinkToAFileOnTheMac() {
        #expect(parseInline("1. [`App/Flow.swift:35`](/Users/me/App/Flow.swift#L35): gone") == [
            .text("1. "), .file("App/Flow.swift:35", path: "/Users/me/App/Flow.swift", line: 35, spans: [.code("App/Flow.swift:35")]), .text(": gone"),
        ])
        #expect(parseInline("[a b](src/My%20File.ts)") == [.file("a b", path: "src/My File.ts", line: nil)])
        #expect(parseInline("[`docs`](https://a.b/c)") == [.link("docs", url: "https://a.b/c", spans: [.code("docs")])])
        #expect(parseInline("[x](mailto:a@b.c)") == [.text("[x](mailto:a@b.c)")])
        #expect(parseInline("arr[0](x)") == [.text("arr[0](x)")])
        let item = parseMarkdown("2. [`Lumiform/Testo/TestoConnectionFlow.swift:94-105`](/Users/me/ios-app/Lumiform/Testo/TestoConnectionFlow.swift#L94): new `mutating func timedOut() -> [Output]`.")
        #expect(list(item.first)?.ordered == true)
        #expect(list(item.first)?.items == [[
            .file("Lumiform/Testo/TestoConnectionFlow.swift:94-105", path: "/Users/me/ios-app/Lumiform/Testo/TestoConnectionFlow.swift", line: 94, spans: [.code("Lumiform/Testo/TestoConnectionFlow.swift:94-105")]),
            .text(": new "), .code("mutating func timedOut() -> [Output]"), .text("."),
        ]])
        #expect(parseInline("`[x](y)`") == [.code("[x](y)")])
    }

    @Test func readsStrikethroughMarksInsideMarksAndBareLinks() {
        #expect(parseInline("~~old~~ **bold `code`** *it's `x`*") == [
            .strike("old"), .text(" "), .bold("bold `code`", spans: [.text("bold "), .code("code")]), .text(" "), .italic("it's `x`", spans: [.text("it's "), .code("x")]),
        ])
        #expect(parseInline("see https://example.com/a?b=1, then (https://x.dev/y).") == [
            .text("see "), .link("https://example.com/a?b=1", url: "https://example.com/a?b=1"), .text(", then ("), .link("https://x.dev/y", url: "https://x.dev/y"), .text(")."),
        ])
        #expect(parseInline("snake__case__name and a ~ b") == [.text("snake__case__name and a ~ b")])
    }

    @Test func takesAnUnterminatedCodeBlockToTheEnd() {
        #expect(parseMarkdown("```\nopen") == [.code(CodeBlock(lang: "", text: "open"))])
        #expect(parseMarkdown("") == [])
    }

    @Test func readsWhatAFenceSaysAfterItsLanguage() {
        #expect(parseMarkdown("```rust lib.rs:94-97\nfn a() {}\n```") == [.code(CodeBlock(lang: "rust", text: "fn a() {}", title: "lib.rs", start: 94, end: 97))])
        #expect(fenceTitle("title=\"a.swift\"") == FenceTitle(title: "a.swift"))
        #expect(fenceTitle("{1,3}") == FenceTitle())
    }

    @Test func parsesALongParagraphQuickly() {
        let long = String(repeating: "word ", count: 40000)
        let start = Date()
        #expect(parseInline(long) == [.text(long)])
        #expect(Date().timeIntervalSince(start) < 1)
    }
}

@Suite("A streaming reply's blocks")
struct SettledCutsTests {
    func blocks(_ t: String) -> [String] {
        let starts = [0] + settledCuts(t)
        let chars = Array(t)
        return starts.enumerated().map { i, s in String(chars[s ..< (i + 1 < starts.count ? starts[i + 1] : chars.count)]) }
    }

    @Test func areCutAtBlankLinesOutsideCodeAndLists() {
        #expect(blocks("One.\n\nTwo.\n\nThr") == ["One.\n\n", "Two.\n\n", "Thr"])
        #expect(settledCuts("```\na\n\nb") == [])
        #expect(settledCuts("1. one\n\n2. two") == [])
        #expect(settledCuts("See [x][d].\n\nMore\n\n[d]: https://a.b") == [])
    }
}
