import LanternView
import Testing

@Suite("Your message, its words and its code")
struct MessagePartsTests {
    static let swift = "func something() {\n  print(\"testing\")\n}"

    private func code(_ lang: String, _ text: String, title: String? = nil, start: Int? = nil, end: Int? = nil) -> MessagePart {
        .code(CodeBlock(lang: lang, text: text, title: title, start: start, end: end))
    }

    @Test func aMessageWithNoFenceIsOnePieceExactlyAsWritten() {
        let text = "  Run `npm test` — then “tell me”.\r\n\r\n\r\n```not a fence``` either\n"
        #expect(messageParts(text) == [.prose(text)])
    }

    @Test func wordsThenOneFenceWithItsLanguage() {
        let text = "Why does this not build?\n\n```swift\n\(Self.swift)\n```"
        #expect(messageParts(text) == [.prose("Why does this not build?"), code("swift", Self.swift)])
    }

    @Test func twoFencesWithWordsBetween() {
        let text = "```swift\nlet a = 1\n```\n\nand\n\n```ts\nconst b = 2\n```"
        #expect(messageParts(text) == [code("swift", "let a = 1"), .prose("and"), code("ts", "const b = 2")])
    }

    @Test func anUnclosedFenceStaysAsText() {
        let text = "Look:\n```swift\nlet a = 1"
        #expect(messageParts(text) == [.prose(text)])
    }

    @Test func aFenceAtTheStartAndOneAtTheEnd() {
        #expect(messageParts("```\nls -a\n```\nwhat is this?") == [code("", "ls -a"), .prose("what is this?")])
        #expect(messageParts("what is this?\n```\nls -a\n```") == [.prose("what is this?"), code("", "ls -a")])
        #expect(messageParts("```sh\nls -a\n```") == [code("sh", "ls -a")])
    }

    @Test func theCodeAndTheWordsKeepTheirSpacing() {
        let text = "first\n\n  second, indented\n```py\ndef f():\n\n    return “x”  \n```"
        #expect(messageParts(text) == [.prose("first\n\n  second, indented"), code("py", "def f():\n\n    return “x”  ")])
    }

    /// Add code writes a fence longer than any run of backticks in the code.
    @Test func codeHoldingBackticksComesBackWhole() {
        let inner = "let fence = \"\"\"\n```swift\nlet a = 1\n```\n\"\"\""
        #expect(messageParts(fenced(inner, lang: "swift")) == [code("swift", inner)])
    }

    @Test func aFenceNamingItsFileAndLines() {
        let text = fenced("retry()", lang: "ts", from: CodeFrom(path: "src/net/link.ts", start: 84, end: 87))
        #expect(messageParts(text) == [code("ts", "retry()", title: "src/net/link.ts", start: 84, end: 87)])
    }

    @Test func anEmptyFenceIsLeftAsText() {
        #expect(messageParts("```\n\n```") == [.prose("```\n\n```")])
    }

    @Test func aShortBlockIsShownWholeAndALongOneIsCut() {
        let fourteen = (1 ... 14).map { "line \($0)" }.joined(separator: "\n")
        #expect(codePreview(fourteen) == CodePreview(text: fourteen, cut: false))
        let forty = (1 ... 40).map { "line \($0)" }.joined(separator: "\n")
        #expect(codePreview(forty) == CodePreview(text: (1 ... 12).map { "line \($0)" }.joined(separator: "\n"), cut: true))
        let minified = String(repeating: "x", count: 9000)
        #expect(codePreview(minified) == CodePreview(text: String(repeating: "x", count: 2000), cut: true))
    }

    @Test func aFenceLineOfWordsIsKeptWhole() {
        for info in ["npm install", "to fix, run:", "sh # install it", "see below."] {
            #expect(messageParts("```\(info)\nx\n```") == [code("", "x", title: info)], "\(info)")
        }
    }

    @Test func aFenceLineThatNamesAFileIsLanguageAndFile() {
        #expect(messageParts("```py main.py\nx\n```") == [code("py", "x", title: "main.py")])
        #expect(messageParts("```sh .zshrc\nx\n```") == [code("sh", "x", title: ".zshrc")])
        // Add code's own, for a file with no dot and one with a space in its path.
        #expect(messageParts(fenced("x", lang: "", from: CodeFrom(path: "Makefile", start: 3, end: 9))) == [code("text", "x", title: "Makefile", start: 3, end: 9)])
        #expect(messageParts("```swift My App/a.swift:3-9\nx\n```") == [code("swift", "x", title: "My App/a.swift", start: 3, end: 9)])
        #expect(messageParts("```rust title=\"lib.rs\"\nx\n```") == [code("rust", "x", title: "lib.rs")])
        #expect(messageParts("```src/a.ts\nx\n```") == [code("", "x", title: "src/a.ts")])
    }
}

@Suite("Your message, worked out once")
struct SentMessageTests {
    @MainActor @Test func eachMessageIsMadeOnce() {
        var made: [String] = []
        let memo = Memo<Int>(limit: 10) { made.append($0); return $0.count }
        #expect(memo("abc") == 3)
        #expect(memo("abc") == 3)
        #expect(memo("de") == 2)
        #expect(made == ["abc", "de"])
    }

    @Test func whatTheBubbleNeeds() {
        let plain = sentMessage("hello")
        #expect(plain.plain)
        #expect(plain.pieces.map(\.long) == [false])
        let long = sentMessage((1 ... 12).map { "line \($0)" }.joined(separator: "\n"))
        #expect(long.pieces.map(\.long) == [true])
        #expect(long.pieces[0].size == "12 lines")
        #expect(long.pieces[0].firstLines == "line 1\nline 2\nline 3\nline 4\nline 5")
        let code = (1 ... 20).map { "x\($0)" }.joined(separator: "\n")
        let both = sentMessage("look\n```sh\n\(code)\n```")
        #expect(!both.plain)
        #expect(both.pieces[1].size == "20 lines")
        #expect(both.pieces[1].preview == codePreview(code))
        #expect(sentMessage("- a\n- b\n" + String(repeating: "x", count: 1500)).pieces[0].firstLines.hasPrefix("• a\n• b"))
    }
}
