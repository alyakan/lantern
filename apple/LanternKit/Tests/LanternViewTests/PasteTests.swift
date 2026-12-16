import LanternView
import Testing

@Suite("Long pastes taken out of the box")
struct PasteTests {
    /// A long paste, as the old app's tests have it.
    static var big: String { String(repeating: "line of a long paste\n", count: 30) }

    @Test func aPasteIsLongByItsCharactersOrItsLines() {
        #expect(!isLong("short"))
        #expect(isLong(String(repeating: "x", count: 500)))
        #expect(isLong(String(repeating: "a\n", count: 10)))
    }

    @Test func aLongPasteIsTakenOutWhateverWasAlreadyTyped() {
        let big = Self.big
        let one = pastedPart("", big)
        #expect(one?.pasted == big)
        #expect(one?.rest == "")
        let two = pastedPart("Explain this: ", "Explain this: " + big)
        #expect(two?.pasted == big)
        #expect(two?.rest == "Explain this: ")
    }

    @Test func aPasteInTheMiddleOfTheWordsLeavesBothSides() {
        let big = Self.big
        let got = pastedPart("before after", "before " + big + "after")
        #expect(got?.pasted == big)
        #expect(got?.rest == "before after")
    }

    @Test func typingAndShortPastesAreLeftAlone() {
        #expect(pastedPart("hel", "hell") == nil)
        #expect(pastedPart("", "a short paste") == nil)
    }

    @Test func aChangeThatTookWordsAwayIsLeftAlone() {
        #expect(pastedPart(Self.big, "x") == nil)
    }

    /// An emoji counts as one character at the edge of a paste, not the UTF-16 units it is made of.
    @Test func anEmojiAtTheEdgeOfAPasteCountsAsOneCharacter() {
        // 250 emoji are 250 Characters though 500 UTF-16 units: still short.
        #expect(!isLong(String(repeating: "👋🏽", count: 250)))
        let big = Self.big
        let one = pastedPart("say 👋🏽", "say 👋🏽" + big)
        #expect(one?.pasted == big)
        #expect(one?.rest == "say 👋🏽")
        let two = pastedPart("a👋🏽b", "a👋🏽" + big + "b")
        #expect(two?.pasted == big)
        #expect(two?.rest == "a👋🏽b")
    }

    @Test func aCardsPreviewIsTheFirstFewLinesThatSaySomething() {
        #expect(previewOf("\n  one \n\ntwo\nthree\nfour") == "one\ntwo\nthree")
        #expect(previewOf("one\ntwo\nthree\nfour", lines: 5) == "one\ntwo\nthree\nfour")
    }

    @Test func aLongTextsSizeIsItsLinesOrItsCharacters() {
        #expect(sizeOf("a\nb") == "2 lines")
        #expect(sizeOf(String(repeating: "a", count: 812)) == "812 characters")
    }

    @Test func aMessageIsTheHeldPastesFirstThenTheWords() {
        #expect(messageWith(held: ["First paste", "Second paste"], text: "And this") == "First paste\n\nSecond paste\n\nAnd this")
    }

    @Test func everyPartIsTrimmedAndEmptyOnesAreLeftOut() {
        #expect(messageWith(held: ["  Padded  ", "   ", "\nBlank\n"], text: "  Words  ") == "Padded\n\nBlank\n\nWords")
        #expect(messageWith(held: [], text: "   ") == "")
    }

    @Test func onlyHeldMakesAMessage() {
        #expect(messageWith(held: ["Just the paste"], text: "") == "Just the paste")
        #expect(messageWith(held: [], text: "Just words") == "Just words")
    }

    /// A "/" first is a command for the agent, and the command must be the message's first word.
    @Test func wordsStartingWithASlashGoFirst() {
        #expect(messageWith(held: ["A paste"], text: "/resume the work") == "/resume the work\n\nA paste")
    }
}