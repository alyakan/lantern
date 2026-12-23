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
}
