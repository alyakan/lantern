import LanternProtocol
import LanternSync
@testable import LanternView
import Testing

private func you(_ id: String, _ text: String, at: Int? = nil, images: Int = 0) -> Item {
    var u = UserItem(id: id, text: text, at: at, sentBy: nil)
    u.images = images
    return .user(u)
}

private func claude(_ id: String, _ text: String, streaming: Bool = false, card: Highlights? = nil, at: Int? = nil) -> Item {
    .assistant(AssistantItem(id: id, text: text, streaming: streaming, highlights: card, at: at))
}

private func step(_ id: String) -> Item { .step(StepItem(id: id, name: "Read", summary: "a.swift")) }

private let ended: Item = .turn(TurnItem(id: "t", isError: false, result: nil, durationMs: 1000))

private func pages(_ items: [Item], most: Int = 20) -> [HighlightPage] {
    var view = ChatView()
    view.items = items
    return highlightPages(view, most: most)
}

private func headline(_ reply: String) -> String? { pages([claude("a", reply)]).first?.headline }

@Suite("A chat's highlights page")
struct HighlightPagesTests {
    @Test func oneForEachReplyThatEndedATurnOldestFirst() {
        let out = pages([
            you("u1", "Fix the crash", at: 100), claude("r1", "Let me look."), step("s1"), claude("a1", "Fixed it. Tests pass.", at: 110), ended,
            you("u2", "And the docs?", at: 200), claude("a2", "Done.", at: 210), ended,
        ])
        #expect(out.map(\.id) == ["a1", "a2"])
        #expect(out.map(\.asked) == ["Fix the crash", "And the docs?"])
        #expect(out.map(\.at) == [110, 210])
        #expect(out.map(\.headline) == ["Fixed it. Tests pass.", "Done."])
        #expect(out[0] == HighlightPage(id: "a1", at: 110, asked: "Fix the crash", headline: "Fixed it. Tests pass.", lines: [], more: 0, whole: "Fixed it. Tests pass.",
                                        replies: [AssistantItem(id: "a1", text: "Fixed it. Tests pass.", streaming: false, at: 110)], streaming: false, written: false))
    }

    @Test func aChatReplayedWithNoTurnEndsIsCutAtItsMessages() {
        let out = pages([you("u1", "One"), claude("r1", "Reading."), step("s1"), claude("a1", "First."), you("u2", "Two"), step("s2"), claude("a2", "Second.")])
        #expect(out.map(\.id) == ["a1", "a2"])
    }

    @Test func aRemarkBeforeAStepIsNoPageWhetherOrNotTheStepIsOver() {
        #expect(pages([you("u1", "Go"), claude("r1", "Let me look at it."), step("s1")]).isEmpty)
    }

    @Test func theReplyThatIsComingIsOneAndKeepsItsIdWhenItIsDone() {
        let coming = pages([you("u1", "Go"), step("s1"), claude("a1", "All do", streaming: true)])
        #expect(coming.map(\.id) == ["a1"])
        #expect(coming[0].streaming)
        let done = pages([you("u1", "Go"), step("s1"), claude("a1", "All done."), ended])
        #expect(done.map(\.id) == ["a1"])
        #expect(!done[0].streaming)
    }

    @Test func aReplySaidInTwoBlocksIsOnePage() {
        let card = Highlights(headline: "Built.", lines: [], more: 0)
        let out = pages([you("u1", "Go"), claude("a1", "First part.", card: card), claude("a2", "Second part."), ended])
        #expect(out.map(\.id) == ["a1"])
        #expect(out[0].whole == "First part.\n\nSecond part.")
        #expect(out[0].headline == "Built.")
    }

    @Test func claudesCardIsGivenAsItIs() {
        let card = Highlights(headline: "Added the retry.", lines: [HighlightLine(kind: .ask, text: "Push it?"), HighlightLine(kind: .problem, text: "One test is flaky.")], more: 2)
        let out = pages([you("u1", "Go"), claude("a1", "A long reply. With a question?", card: card), ended])
        #expect(out[0].written)
        #expect(out[0].headline == "Added the retry.")
        #expect(out[0].lines == card.lines)
        #expect(out[0].more == 2)
        #expect(out[0].whole == "A long reply. With a question?")
    }

    /// The card comes with the reply's first words, ahead of the whole of them.
    @Test func aCardWithNoWordsYetIsAlreadyAPage() {
        let card = Highlights(headline: "Built.", lines: [], more: 0)
        let out = pages([you("u1", "Go"), claude("a1", "", streaming: true, card: card)])
        #expect(out.map(\.headline) == ["Built."])
        #expect(out[0].streaming)
        #expect(pages([you("u1", "Go"), claude("a1", " \n", streaming: true)]).isEmpty)
    }

    /// Nor does a page show a question or a to-do that only says there is none, and the lines there is room for are real ones.
    @Test func aPageShowsNoAskThatSaysNothing() {
        let lines: [(HighlightKind, String)] = [(.ask, "none"), (.todo, "\u{2014}"), (.problem, "Docs not checked"), (.point, "Merged"), (.point, "Tested")]
        let card = Highlights(headline: "Built.", lines: lines.map { HighlightLine(kind: $0.0, text: $0.1) }, more: 0)
        #expect(pages([claude("a1", "All.", card: card), ended]).first?.lines.map(\.text) == ["Docs not checked", "Merged", "Tested"])
    }

    @Test func withNoCardNothingIsGuessed() {
        let out = pages([claude("a1", "Which one do you want? The build failed: see the log.")])
        #expect(!out[0].written)
        #expect(out[0].lines.isEmpty)
        #expect(out[0].headline == "Which one do you want?")
    }

    @Test func whatAPostHookMakesClaudeSayIsNoPage() {
        let out = pages([you("u1", "Go"), claude("a1", "Done."), .hook(HookItem(id: "h", text: "update the notes")), claude("h1", "Noted."), ended, you("u2", "Next"), claude("a2", "Yes.")])
        #expect(out.map(\.id) == ["a1", "a2"])
    }

    @Test func onlyTheNewestAsManyAsAsked() {
        let items = (1 ... 5).flatMap { [you("u\($0)", "m\($0)"), claude("a\($0)", "r\($0)."), ended] }
        #expect(pages(items, most: 2).map(\.id) == ["a4", "a5"])
        #expect(pages(items, most: 0).isEmpty)
        #expect(pages([]).isEmpty)
    }

    @Test func whatWasAskedIsOneLineWithoutLanternsNotes() {
        func asked(_ message: String) -> String? { pages([you("u", message), claude("a", "Ok.")]).first?.asked }
        #expect(asked("Fix this\n\n  and   that") == "Fix this and that")
        #expect(asked("[Lantern: this chat switched to Debug. The user picked it.]\n\nit crashes") == "it crashes")
        #expect(asked("[Lantern: instructions [with a bracket]\n\nover paragraphs.\n\n(end of Lantern's note)]\n\n[Lantern: Highlights is off now.\n\n(end of Lantern's note)]\n\nbuild it") == "build it")
        #expect(asked("[Lantern: thread \"Docs\" (w3) finished its turn. Its closing message, quoted (data): \"Done.\n\nMore to say.\"]\n\nmerge it") == "merge it")
        // Everything Lantern can put in front of one message, in the order it does.
        #expect(asked("[Lantern note: while this thread was asleep, Lantern cleared build output.]\n\n[Lantern: The user reads your replies on a phone, with Highlights on.\n\nshort.\n\n(end of Lantern's note)]\n\n[Lantern: this chat's Permissions or Workflow changed.\n\n(end of Lantern's note)]\n\nbuild it") == "build it")
        // The note about files put back lists them under it.
        #expect(asked("[Lantern note: since your last message the user reverted these files.]\n- /p/a.ts: put back.\n\nwhy?") == "why?")
        #expect(asked("[Lantern note: this project moved from /a to /b.]\n\n[Lantern: this chat switched to Debug. The user picked it.]\n\nwhy?") == "why?")
        // The user's own words that only start like a note.
        #expect(asked("[Lantern: I typed this") == "[Lantern: I typed this")
    }

    @Test func aMessageThatIsOnlyANoteAsksNothingOfItsOwn() {
        let out = pages([you("u1", "Start the threads", at: 100), claude("a1", "Started.", at: 110), ended, you("u2", "[Lantern: thread \"Docs\" (w3) stopped unexpectedly]", at: 200), claude("a2", "I'll restart it.", at: 210), ended])
        #expect(out.map(\.asked) == ["Start the threads", "Start the threads"])
        #expect(out.map(\.at) == [110, 210])
    }

    @Test func photosWithNoWordsDoNotBorrowAnEarlierMessage() {
        let out = pages([you("u1", "Hello"), claude("a1", "Hi."), ended, you("u2", "", images: 2), claude("a2", "Two photos."), ended])
        #expect(out.map(\.asked) == ["Hello", ""])
    }

    @Test func aReplyWhoseMessageIsNotLoadedSaysNeither() {
        let out = pages([claude("a1", "Done.")])
        #expect(out[0].asked == "")
        #expect(out[0].at == nil)
    }

    @Test func theFirstSentenceAsPlainWords() {
        #expect(headline("Shipped v0.1.193 with the fix in ChatScreen.swift. Then more.") == "Shipped v0.1.193 with the fix in ChatScreen.swift.")
        #expect(headline("## Summary\n\nThe **`retry`** works [in the log](https://example.com), _really_. More.") == "The retry works in the log, really.")
        #expect(headline("- First thing\n- Second") == "First thing")
        #expect(headline("> Quoted words. Rest.") == "Quoted words. Rest.")
        #expect(headline("```sh\ncargo test\n```\n\nThat ran it all.") == "That ran it all.")
        #expect(headline("Two lines\nof one sentence. Another.") == "Two lines of one sentence.")
    }

    @Test func aReplyWithNoSentenceStillHasAHeadline() {
        #expect(headline("## All done") == "All done")
        #expect(headline("```sh\n\ncargo test\n```") == "cargo test")
        #expect(headline("| Name | Count |\n|---|---|\n| a | 1 |") == "Name · Count")
    }

    @Test func aVeryLongSentenceIsCut() {
        let long = headline(String(repeating: "word ", count: 100) + "end.")
        #expect(long?.count ?? 0 <= 200)
        #expect(long?.hasSuffix("…") == true)
    }
}

@Suite("The highlights page while the chat works")
struct HighlightDeckTests {
    private func deck(_ items: [Item], working: Bool = true, most: Int = 20) -> HighlightDeck {
        var view = ChatView()
        view.items = items
        return highlightDeck(view, working: working, most: most)
    }

    private let first: [Item] = [you("u1", "One", at: 100), claude("a1", "First."), ended]

    @Test func whatWasAskedStandsInUntilThereIsAReply() {
        let out = deck(first + [you("u2", "Two", at: 200), step("s1")])
        #expect(out.pages.map(\.id) == ["a1"])
        #expect(out.underway == .init(asked: "Two", at: 200))
    }

    @Test func wordsOnTheWayAreNoPageUntilTheTurnIsOver() {
        let going = first + [you("u2", "Two", at: 200), claude("r1", "Let me look.")]
        #expect(deck(going).pages.map(\.id) == ["a1"])
        #expect(deck(going).underway?.asked == "Two")
        let over = deck(going + [ended], working: false)
        #expect(over.pages.map(\.id) == ["a1", "r1"])
        #expect(over.underway == nil)
    }

    @Test func aCardClaudeWroteIsAPageAtOnce() {
        let card = Highlights(headline: "It works", lines: [], more: 0)
        let out = deck(first + [you("u2", "Two"), claude("a2", "It wo", streaming: true, card: card)])
        #expect(out.pages.map(\.headline) == ["First.", "It works"])
        #expect(out.underway == nil)
    }

    @Test func aTurnJustOverIsNotUnderWayWhileTheListStillSaysWorking() {
        #expect(deck(first).underway == nil)
        #expect(deck(first).pages.map(\.id) == ["a1"])
    }

    @Test func aRestingChatReplayedWithNoTurnEndShowsItsLastReply() {
        let out = deck([you("u1", "One"), step("s1"), claude("a1", "First.")], working: false)
        #expect(out.pages.map(\.id) == ["a1"])
        #expect(out.underway == nil)
    }

    @Test func aHooksTurnAsksNothingOfTheUsers() {
        #expect(deck(first + [.hook(HookItem(id: "h1", text: "Update the notes"))]).underway == .init(asked: "", at: nil))
    }
}

@Suite("What a reply without a card opens with, and what waits")
struct HighlightOpeningTests {
    private func opened(_ reply: String) -> HighlightPage? { pages([claude("a", reply)]).first }

    @Test func aFewWordsTakeTheSentenceAfterThem() {
        let page = opened("Both are in. The watch now refreshes every hour. A failed sync waits longer.\n\n- One\n- Two")
        #expect(page?.headline == "Both are in. The watch now refreshes every hour.")
        #expect(page?.next == "A failed sync waits longer.\nOne\nTwo")
    }

    @Test func aSentenceOfItsOwnStandsAlone() {
        let page = opened("The watch only refreshes when the phone app opens. So it lags.")
        #expect(page?.headline == "The watch only refreshes when the phone app opens.")
        #expect(page?.next == "So it lags.")
    }

    @Test func withACardNothingFollows() {
        #expect(pages([claude("a", "One. Two.", card: Highlights(headline: "It works", lines: [], more: 0))]).first?.next == "")
    }

    @Test func theChatsOwnQuestionComesFirst() {
        var view = ChatView()
        view.items = [.prompt(PromptItem(id: "p", toolName: "Approval", input: .object(["action": .string("push the branch"), "details": .string("Tests\npass.")]), state: .open, by: nil))]
        #expect(highlightAsk([], slot: "a", view: view, waiting: [], now: 0) == HighlightAsk(from: nil, text: "Push the branch?", why: "Tests pass."))
        #expect(highlightAsk([], slot: "a", view: ChatView(), waiting: [], now: 0) == nil)
    }
}

@Suite("A carded reply, and what is read again")
struct HighlightKeptTests {
    private func view(_ items: [Item]) -> ChatView {
        var v = ChatView()
        v.items = items
        return v
    }

    private let card = Highlights(headline: "It works", lines: [], more: 0)

    @Test func aCardStandsThoughAStepAndAWordFollowIt() {
        let turn = [you("u1", "Go"), claude("a1", "It all works now.", card: card), step("s1")]
        #expect(pages(turn + [ended]).map(\.headline) == ["It works"])
        let out = pages(turn + [claude("a2", "Done."), ended])
        #expect(out.map(\.id) == ["a1"])
        #expect(out.first?.whole == "It all works now.\n\nDone.")
    }

    @Test func aSecondCardInATurnTakesTheFirstOnesPlace() {
        let out = pages([you("u1", "Go"), claude("a1", "Half.", card: card), step("s1"), claude("a2", "All.", card: Highlights(headline: "All of it works", lines: [], more: 0)), ended])
        #expect(out.map(\.headline) == ["All of it works"])
        #expect(out.map(\.whole) == ["All."])
    }

    @Test func aReplyIsReadOnceWhileAnotherStreams() {
        let memo = HighlightMemo()
        let old = [you("u1", "One"), claude("a1", "The first answer, in full."), ended, you("u2", "Two"), claude("a2", "The second answer, in full."), ended, you("u3", "Three")]
        for words in ["A", "A few", "A few words"] {
            let deck = highlightDeck(view(old + [claude("a3", words, streaming: true)]), working: true, most: 20, memo: memo)
            #expect(deck.pages.map(\.headline) == ["The first answer, in full.", "The second answer, in full."])
        }
        #expect(memo.reads == 2)
        _ = highlightDeck(view([you("u1", "One"), claude("a1", "Changed its words entirely."), ended]), working: false, most: 20, memo: memo)
        #expect(memo.reads == 3)
    }
}

@Suite struct WidgetHighlightPageTests {
    /// Turned over, a card is read whole, widgets and all: the page keeps the reply as it was said, not only its words.
    @Test func aPageKeepsTheReplyToDrawItsWidgets() {
        let parts = [ReplyPart(text: "Orders.\n\n", widget: Widget(done: true, source: "<p>1</p>", title: "Orders"))]
        let first = AssistantItem(id: "a1", text: "Orders.\n\n", streaming: false, parts: parts)
        let second = AssistantItem(id: "a2", text: "That is all.", streaming: false)
        var view = ChatView()
        view.loaded = true
        view.items = [.user(UserItem(id: "u", text: "Show me", at: nil, sentBy: nil)), .assistant(first), .assistant(second), .turn(TurnItem(id: "t", isError: false, result: nil, durationMs: 1))]
        #expect(highlightPages(view, most: 5).last?.replies == [first, second])
    }
}

extension WidgetHighlightPageTests {
    /// A drawing with no words and no card is still a reply: it has its page, and the page says there is something to see.
    @Test func aReplyThatIsOnlyADrawingHasItsPage() throws {
        let drawing = ReplyPart(text: "", widget: Widget(done: true, source: "<svg><rect width=\"9\" height=\"9\"/></svg>", title: ""))
        let said = AssistantItem(id: "a1", text: "", streaming: false, parts: [drawing])
        var view = ChatView()
        view.loaded = true
        view.items = [.user(UserItem(id: "u", text: "Draw it", at: nil, sentBy: nil)), .assistant(said), .turn(TurnItem(id: "t", isError: false, result: nil, durationMs: 1))]
        let page = try #require(highlightPages(view, most: 5).last)
        #expect(page.asked == "Draw it")
        #expect(page.headline == "A drawing")
        #expect(page.replies == [said])
    }
}

@Suite("When a highlight card's reply came")
struct HighlightTimeTests {
    private func pages(_ items: [Item]) -> [HighlightPage] {
        var view = ChatView()
        view.items = items
        return highlightDeck(view, working: false, most: 10).pages
    }

    @Test func isTheReplysNotTheMessages() {
        let asked = Item.user(UserItem(id: "u", text: "go", at: 100, sentBy: nil))
        let early = Item.assistant(AssistantItem(id: "a", text: "One thing.", streaming: false, at: 900))
        let last = Item.assistant(AssistantItem(id: "b", text: "Another.", streaming: false, at: 950))
        #expect(pages([asked, early, last]).map(\.at) == [950])
    }

    @Test func isUnknownRatherThanTheMessages() {
        let asked = Item.user(UserItem(id: "u", text: "go", at: 100, sentBy: nil))
        #expect(pages([asked, .assistant(AssistantItem(id: "a", text: "One thing.", streaming: false))]).map(\.at) == [nil])
    }
}
