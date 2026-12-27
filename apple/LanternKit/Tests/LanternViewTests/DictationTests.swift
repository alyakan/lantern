import LanternView
import Testing

@Suite("What dictation writes into the box")
struct DictationTests {
    @Test func showsWhatIsHeardAsItComesEachGuessReplacingTheLast() {
        var d = beginDictation("")
        d = dictate(d, "hello", isFinal: false)
        #expect(d.shown == "hello")
        d = dictate(d, "hello there", isFinal: false)
        #expect(d.shown == "hello there")
    }

    @Test func addsToWhatTheBoxAlreadySaysWithOneSpaceBetween() {
        #expect(dictate(beginDictation("Fix the bug"), "in the parser", isFinal: false).shown == "Fix the bug in the parser")
        #expect(dictate(beginDictation("Fix it. "), "Then test", isFinal: false).shown == "Fix it. Then test")
        #expect(dictate(beginDictation("Fix it.\n"), "Then test", isFinal: false).shown == "Fix it.\nThen test")
    }

    @Test func keepsAFinishedStretchAndGoesOnAfterIt() {
        var d = beginDictation("")
        d = dictate(d, "first part", isFinal: true)
        d = dictate(d, "second", isFinal: false)
        #expect(d.shown == "first part second")
        d = dictate(d, "second part", isFinal: true)
        d = dictate(d, "third", isFinal: true)
        #expect(d.shown == "first part second part third")
    }

    @Test func neverWritesALeadingBangWhichWouldTurnTheBoxIntoATerminal() {
        #expect(dictate(beginDictation(""), "! rm -rf", isFinal: false).shown == "rm -rf")
        #expect(dictate(beginDictation(""), "!!ls", isFinal: true).shown == "ls")
        #expect(dictate(beginDictation("hey!"), "you", isFinal: true).shown == "hey! you")
    }

    @Test func ignoresEmptyResults() {
        #expect(dictate(beginDictation("hi"), "  ", isFinal: true).shown == "hi")
    }

    /// What the box says after these guesses, one after another. "|" at the end: the recognizer said the stretch had ended.
    private func said(_ guesses: [String], last: String? = nil, box: String = "") -> String {
        var d = beginDictation(box)
        for g in guesses { d = dictate(d, g.replacingOccurrences(of: "|", with: ""), isFinal: false, ended: g.hasSuffix("|")) }
        if let last { d = dictate(d, last, isFinal: true) }
        return d.shown
    }

    @Test func aPauseKeepsWhatWasSaidBeforeIt() {
        #expect(said(["I want", "I want the app to", "I want the app to help.|", "And", "And then it"]) == "I want the app to help. And then it")
        #expect(said(["Yes.|", "And then we go"]) == "Yes. And then we go")
        #expect(said(["First one.|", "Second one.|", "Third"], last: "Third one.", box: "Note:") == "Note: First one. Second one. Third one.")
    }

    @Test func aPauseKeepsItAlsoWhenTheRecognizerDidntSayTheStretchEnded() {
        #expect(said(["I want the app to help me", "And", "And then it"]) == "I want the app to help me And then it")
        #expect(said(["I want the app to help me", "I", "I also need"]) == "I want the app to help me I also need")
    }

    @Test func aStretchThatOnlyChangesIsNotWrittenTwice() {
        #expect(said(["wreck a nice", "recognize", "recognize speech"]) == "recognize speech")
        #expect(said(["hello there", "hello", "hello their friend"]) == "hello their friend")
        #expect(said(["Fix the bug.|", "Fix the bug", "Fix the bug in the parser"]) == "Fix the bug in the parser")
        #expect(said(["Fix the bug.|", "Fix the bug.", "Then test"]) == "Fix the bug. Then test")
        #expect(said(["Fix the bug.|"], last: "Fix the bug.") == "Fix the bug.")
    }

    @Test func aRecognizerThatGoesBackToTheWholeTextDoesntRepeatIt() {
        #expect(said(["I want the app to help", "I", "I want the app to help me read"]) == "I want the app to help me read")
        #expect(said(["First one.|", "Second"], last: "First one. Second one.", box: "Note:") == "Note: First one. Second one.")
    }

    @Test func anEmptyResultNeverTakesWordsAway() {
        #expect(said(["Fix the bug", ""]) == "Fix the bug")
        #expect(said(["Fix the bug"], last: "") == "Fix the bug")
    }

    @Test func aPauseWorksInLanguagesWrittenWithoutSpacesAndFromRightToLeft() {
        #expect(said(["今日は天気がいいです|", "散歩に"]) == "今日は天気がいいです 散歩に")
        #expect(said(["أريد أن أذهب|", "إلى البيت"]) == "أريد أن أذهب إلى البيت")
    }
}

@Suite("Which language to listen in")
struct DictationLanguageTests {
    let apple = ["ar-SA", "de-DE", "en-AU", "en-GB", "en-US", "fr-CA", "fr-FR"]

    @Test func usesThePhonesOwnLanguageWhenTheRecognizerHasIt() {
        #expect(pickLanguage("en-GB", apple) == .some("en-GB"))
        #expect(pickLanguage("fr_FR", apple) == .some("fr-FR"))
    }

    @Test func takesANearbyOneWhenItHasnt() {
        #expect(pickLanguage("en-EG", apple) == .some("en-US"))
        #expect(pickLanguage("fr-CH", apple) == .some("fr-FR"))
        #expect(pickLanguage("ar-EG", apple) == .some("ar-SA"))
        #expect(pickLanguage("de", apple) == .some("de-DE"))
    }

    @Test func givesUpWhenTheLanguageIsntThereAtAll() {
        #expect(pickLanguage("sw-KE", apple) == .unsupported)
    }

    @Test func triesThePhonesLanguageAsItIsWhenTheRecognizerListsNone() {
        #expect(pickLanguage("en-EG", []) == .some("en-EG"))
        #expect(pickLanguage(nil, []) == .phoneDecides)
        #expect(pickLanguage(nil, apple) == .phoneDecides)
    }
}

@Suite("What is said when dictation can't go on")
struct DictationProblemTests {
    @Test func pointsToSettingsWhenTheMicrophoneOrSpeechWasRefused() {
        #expect(dictationProblem(.notAllowed)?.contains("Settings") == true)
        #expect(DictationFailure.notAllowed.needsSettings)
        #expect(!DictationFailure.network.needsSettings)
        #expect(dictationProblem(.languageNotSupported) == "Your phone can't turn this language into text yet.")
    }

    @Test func saysNothingWhenThePersonStoppedItOrSaidNothing() {
        #expect(dictationProblem(.stopped) == nil)
    }

    @Test func stopsByItselfAfterEightSecondsOfSilence() {
        #expect(dictationSilenceMs == 8000)
    }
}
