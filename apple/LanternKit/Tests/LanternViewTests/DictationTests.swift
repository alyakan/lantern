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
