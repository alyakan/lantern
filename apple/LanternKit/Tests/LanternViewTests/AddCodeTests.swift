import LanternView
import Testing

@Suite("Code added to a message")
struct AddCodeTests {
    @Test func guessesTheLanguageFromTheMarksLanguagesLeave() {
        #expect(guessLang(#"{ "a": 1 }"#) == "json")
        #expect(guessLang("fn main() {}\n") == "rust")
        #expect(guessLang("import SwiftUI\nstruct A: View {}") == "swift")
        #expect(guessLang("def go():\n  pass") == "py")
        #expect(guessLang("export const a = 1;") == "ts")
        #expect(guessLang("git status") == "sh")
        #expect(guessLang("hello there") == "")
        // Brackets that aren't JSON are not called JSON.
        #expect(guessLang("{ not json }") == "")
    }

    @Test func fencesCodeWithAFenceLongerThanAnyBackticksInItAndTakesItApartAgain() {
        #expect(fenced("\n\nlet a = 1;\n\n", lang: "ts") == "```ts\nlet a = 1;\n```")
        let tricky = fenced("say ```hi```", lang: "")
        #expect(tricky == "````\nsay ```hi```\n````")
        #expect(unfenced(tricky) == Unfenced(lang: "", code: "say ```hi```"))
        #expect(unfenced("```ts\nlet a = 1;\n```") == Unfenced(lang: "ts", code: "let a = 1;"))
        #expect(unfenced("just words") == nil)
        #expect(langTag("ts") == "TS")
        #expect(langTag("") == "Code")
    }

    @Test func codeFromAFileNamesItAndItsLines() {
        let block = fenced("a\nb", lang: "", from: CodeFrom(path: "mobile/src/net/connection.ts", start: 84, end: 85))
        #expect(block == "```text mobile/src/net/connection.ts:84-85\na\nb\n```")
        #expect(unfenced(block) == Unfenced(lang: "", code: "a\nb", path: "mobile/src/net/connection.ts", start: 84, end: 85))
    }

    @Test func aPathSaysItsNameFolderAndLanguage() {
        #expect(nameAndDir("mobile/src/net/connection.ts") == ("connection.ts", "mobile/src/net"))
        #expect(nameAndDir("README.md") == ("README.md", ""))
        #expect(langOfPath("apple/Lantern/RootView.swift") == "swift")
        #expect(langOfPath("src-tauri/src/lib.RS") == "rust")
        #expect(langOfPath("Makefile") == "")
    }

    @Test func linesArePickedByATapThenATapElsewhereForTheLinesBetween() {
        #expect(pickLine(nil, 4) == LinePick(start: 4, end: 4))
        #expect(pickLine(LinePick(start: 4, end: 4), 9) == LinePick(start: 4, end: 9))
        #expect(pickLine(LinePick(start: 4, end: 4), 2) == LinePick(start: 2, end: 4))
        // A tap on the one line picked unpicks it; with several picked, a tap starts again.
        #expect(pickLine(LinePick(start: 4, end: 4), 4) == nil)
        #expect(pickLine(LinePick(start: 4, end: 9), 12) == LinePick(start: 12, end: 12))
        #expect(LinePick(start: 4, end: 9).label == "4–9")
        #expect(LinePick(start: 4, end: 4).label == "4")
    }
}
