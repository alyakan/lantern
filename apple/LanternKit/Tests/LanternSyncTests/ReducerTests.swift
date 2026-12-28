import Foundation
import LanternProtocol
import LanternSync
import Testing

private typealias E = RemoteEvent

private func event(_ slot: String, _ seq: Int, _ e: RemoteEvent) -> SyncAction {
    .pushed(.event(.init(event: e, seq: seq, slot: slot)))
}

private func reset(_ slot: String, _ seq: Int, _ events: [RemoteEvent], page: Int = 0, done: Bool = true, hidden: Int = 0) -> SyncAction {
    .pushed(.reset(.init(done: done, events: events, hidden: hidden, page: page, seq: seq, slot: slot)))
}

private func run(_ actions: [SyncAction], from: SyncState = SyncState()) -> SyncState {
    actions.reduce(from) { reduce($0, $1) }
}

private func items(_ s: SyncState, _ slot: String = "a") -> [Item] {
    s.views[slot]?.items ?? []
}

private func user(_ text: String, at: Int?, by: String? = nil, images: Int? = nil) -> RemoteEvent {
    .userText(.init(at: at, images: images, sentBy: by, text: text))
}

private func done(_ ms: Int = 1, error: Bool = false, result: String? = "done", window: Int? = nil) -> RemoteEvent {
    .turnDone(.init(contextWindow: window, durationMs: ms, isError: error, result: result))
}

private let turn: [RemoteEvent] = [
    user("ship it", at: 1, by: "desktop"),
    .thinking,
    .textDelta(.init(blockId: "b1", text: "Bump")),
    .textDelta(.init(blockId: "b1", text: "ing")),
    .assistantText(.init(blockId: "b1", text: "Bumping the version.")),
    .toolStarted(.init(name: "Edit", summary: "package.json", toolUseId: "t1")),
    .fileEdited(.init(added: 1, created: false, path: "/p/package.json", removed: 1, toolUseId: "t1")),
    .toolFinished(.init(isError: false, toolUseId: "t1")),
    .toolStarted(.init(name: "Bash", summary: "npm test", toolUseId: "t2")),
    .testsRan(.init(command: "npm test", failed: 0, passed: 412, skipped: 2, toolUseId: "t2")),
    .toolFinished(.init(isError: false, toolUseId: "t2")),
    done(3000),
]

private func live(_ events: [RemoteEvent], slot: String = "a", from: Int = 1) -> [SyncAction] {
    events.enumerated().map { event(slot, $0.offset + from, $0.element) }
}

@Suite("Whether the chat list and what waits have come")
struct LoadedTests {
    @Test func areNotKnownUntilTheMacHasSentThemEvenWhenThereAreNone() {
        #expect(!SyncState().chatsLoaded && !SyncState().waitingLoaded)
        let chatsOnly = run([.pushed(.chats(.init(chats: [])))])
        #expect(chatsOnly.chatsLoaded && !chatsOnly.waitingLoaded)
        let both = run([.waiting([], observed: [:])], from: chatsOnly)
        #expect(both.chatsLoaded && both.waitingLoaded)
    }

    @Test func stayKnownWhenTheMacStartsANewRun() {
        let known = run([.pushed(.chats(.init(chats: []))), .waiting([], observed: [:])])
        let s = run([.welcome(epoch: 7)], from: known)
        #expect(s.chatsLoaded && s.waitingLoaded)
    }

    @Test func aChatIsNotLoadedUntilTheMacSendsItEvenWhenItIsEmpty() {
        #expect(!ChatView().loaded && ChatView().loadError == nil)
        let s = run([reset("a", 0, [])])
        #expect(s.views["a"]?.loaded == true)
        #expect(s.views["a"]?.items.isEmpty == true)
    }

    @Test func keepsWhyAskingFailedUntilAskedAgainOrTheHistoryComes() {
        let failed = run([.loadFailed(slot: "a", why: "That chat isn't open.")])
        #expect(failed.views["a"]?.loaded == false)
        #expect(failed.views["a"]?.loadError == "That chat isn't open.")
        #expect(run([.loadStarted(slot: "a")], from: failed).views["a"]?.loadError == nil)
        let loaded = run([reset("a", 3, turn)], from: failed)
        #expect(loaded.views["a"]?.loaded == true && loaded.views["a"]?.loadError == nil)
    }

    @Test func startingToLoadChangesNothingForAChatThatHasNoViewYet() {
        #expect(run([.loadStarted(slot: "a")]) == SyncState())
    }
}

@Suite("A chat, built from its events")
struct ChatEventsTests {
    @Test func streamsTextFoldsStepsWithTheirEditsAndTestsAndEndsTheTurn() {
        let s = run(live(turn))
        #expect(items(s).map(\.kind) == [.user, .assistant, .step, .step, .turn])
        guard case let .assistant(a) = items(s)[1], case let .step(edit) = items(s)[2], case let .step(test) = items(s)[3] else {
            Issue.record("wrong items")
            return
        }
        #expect(a.text == "Bumping the version." && !a.streaming)
        #expect(edit.name == "Edit" && edit.done)
        #expect(edit.edits == [FileEdit(path: "/p/package.json", created: false, added: 1, removed: 1)])
        #expect(test.tests == StepTests(passed: 412, failed: 0, skipped: 2))
        #expect(s.views["a"]?.seq == turn.count)
        #expect(s.views["a"]?.thinking == false)
    }

    @Test func applyingTheSameEventsAgainChangesNothing() {
        let once = run(live(turn))
        let twice = run(live(turn), from: once)
        #expect(items(twice) == items(once))
    }

    @Test func aCatchUpThatOverlapsLiveEventsShowsEachThingOnce() {
        let start = run(live(Array(turn.prefix(4))))
        let afterReset = run([reset("a", 8, Array(turn.prefix(8)))], from: start)
        let rest = run(live(Array(turn.dropFirst(4)), from: 5), from: afterReset)
        #expect(items(rest).filter { $0.kind == .assistant }.count == 1)
        #expect(items(rest).filter { $0.kind == .step }.count == 2)
        #expect(items(rest).last?.kind == .turn)
    }

    @Test func aLateStreamedPieceDoesntAddToABlockThatIsAlreadyWhole() {
        let s = run([event("a", 1, .assistantText(.init(blockId: "b", text: "Whole."))), event("a", 2, .textDelta(.init(blockId: "b", text: " more")))])
        guard case let .assistant(a) = items(s)[0] else { Issue.record("not an answer"); return }
        #expect(a.text == "Whole.")
    }

    @Test func aResetsFirstPageStartsOverAndLaterPagesAddToIt() {
        let before = run([event("a", 1, user("old", at: 1))])
        let page0 = run([reset("a", 20, [user("new", at: 9)], page: 0, done: false, hidden: 4)], from: before)
        #expect(items(page0).map(\.text) == ["new"])
        #expect(page0.views["a"]?.seq == 20 && page0.views["a"]?.hidden == 4 && page0.views["a"]?.resetting == true)
        let page1 = run([reset("a", 20, [.assistantText(.init(blockId: "x", text: "reply"))], page: 1, done: true, hidden: 4)], from: page0)
        #expect(items(page1).count == 2)
        #expect(page1.views["a"]?.resetting == false)
    }

    @Test func saysHowManyEventsACatchUpCoveredOnlyForAChatThatWasFollowedBefore() {
        let first = run([reset("a", 20, [user("hi", at: 1)])])
        #expect(first.views["a"]?.caughtUp == 0)
        let again = run([reset("a", 35, [user("hi", at: 1)])], from: first)
        #expect(again.views["a"]?.caughtUp == 15)
        #expect(run([reset("a", 35, [], page: 1)], from: again).views["a"]?.caughtUp == 15)
        #expect(run([reset("a", 35, [])], from: again).views["a"]?.caughtUp == 0)
    }

    @Test func earlierTurnsGoBeforeWhatIsShownOnce() {
        let s = run([reset("a", 5, [user("recent", at: 9)], hidden: 3)])
        let more = reduce(s, .earlier(slot: "a", events: [user("first", at: 1)], hidden: 0))
        #expect(items(more).map(\.text) == ["first", "recent"])
        #expect(more.views["a"]?.hidden == 0)
    }

    @Test func eventsOfOtherChatsDontTouchThisOne() {
        let s = run([event("b", 1, .thinking)])
        #expect(s.views["a"] == nil)
        #expect(s.views["b"]?.thinking == true)
    }
}

@Suite("Turns")
struct TurnTests {
    @Test func aTurnsEndAppliedTwiceIsOneEndAndEachTurnHasItsOwn() {
        let first: [RemoteEvent] = [user("one", at: 1), done(result: "a")]
        let second: [RemoteEvent] = [user("two", at: 2), done(result: "b")]
        var s = run(live(first + first + second + second))
        #expect(items(s).filter { $0.kind == .turn }.count == 2)
        s = run([reset("a", 20, first + second)], from: s)
        #expect(items(s).filter { $0.kind == .turn }.count == 2)
        #expect(items(s).filter { $0.kind == .user }.count == 2)
    }

    @Test func aStoppedTurnAndTheStepItCutShortAreStoppedNotFailed() {
        let s = run(live([
            user("long job", at: 1),
            .toolStarted(.init(name: "Bash", summary: "npm test", toolUseId: "t1")),
            .turnStopping,
            .toolFinished(.init(isError: true, toolUseId: "t1")),
            done(error: true, result: "interrupted"),
        ]))
        guard case let .step(step)? = items(s).first(where: { $0.kind == .step }), case let .turn(t)? = items(s).first(where: { $0.kind == .turn }) else {
            Issue.record("missing items"); return
        }
        #expect(step.done && !step.isError)
        #expect(!t.isError && t.stopped)
        #expect(s.views["a"]?.stopping == false)
    }

    @Test func aStepTheMacSaysWasTurnedAwayIsNotAFailure() {
        let s = run(live([
            user("go", at: 1),
            .toolStarted(.init(name: "Bash", summary: "rm x", toolUseId: "t1")),
            .toolFinished(.init(blocked: true, isError: true, toolUseId: "t1")),
            .toolStarted(.init(name: "Bash", summary: "cargo test", toolUseId: "t2")),
            .toolFinished(.init(isError: true, toolUseId: "t2")),
        ]))
        let steps = items(s).compactMap { item -> StepItem? in if case let .step(step) = item { step } else { nil } }
        #expect(steps.map(\.blocked) == [true, false])
        #expect(steps.map(\.isError) == [false, true])
    }

    @Test func aMessageSentWhileAStoppedTurnEndsLeavesItStopped() {
        let s = run(live([
            user("long job", at: 1),
            .turnStopping,
            user("and this", at: 2),
            done(error: true, result: "interrupted"),
        ]))
        guard case let .turn(t)? = items(s).first(where: { $0.kind == .turn }) else { Issue.record("no turn"); return }
        #expect(!t.isError && t.stopped)
    }

    @Test func aStopThatLandsAfterTheTurnEndedIsForgotten() {
        let s = run(live([
            user("long job", at: 1),
            done(result: "ok"),
            .turnStopping,
            user("again", at: 2),
            done(error: true, result: "boom"),
        ]))
        guard case let .turn(t)? = items(s).last(where: { $0.kind == .turn }) else { Issue.record("no turn"); return }
        #expect(t.isError && !t.stopped)
    }

    @Test func aMessageRunAsATurnOfItsOwnKeepsBothTurnsEnds() {
        let s = run(live([
            user("long job", at: 1),
            user("and this", at: 2),
            done(result: "first"),
            .assistantText(.init(blockId: "a2", text: "Covered.")),
            done(result: "second"),
            done(result: "second"),
        ]))
        #expect(items(s).map(\.kind) == [.user, .user, .turn, .assistant, .turn])
    }

    private let mac = "desktop"
    private let reply = RemoteEvent.textDelta(.init(blockId: "a1", text: "Looking"))
    private let step = RemoteEvent.toolStarted(.init(name: "Bash", summary: "npm test", toolUseId: "t1"))
    private let stepDone = RemoteEvent.toolFinished(.init(isError: false, toolUseId: "t1"))
    private let started = RemoteEvent.sessionStarted(.init(sessionId: "s"))
    private let gone = RemoteEvent.sessionEnded(.init(code: 1))
    /// The Mac says this when a claude starts (a restart, another account or preset, a wake).
    private let newClaude = RemoteEvent.commands(.init(commands: []))

    private func texts(_ s: SyncState) -> [String] {
        items(s).compactMap { if case let .user(u) = $0 { u.text } else { nil } }
    }

    @Test func aMessageTheMacTakesUpAsATurnOfItsOwnShowsThePhoneWorking() {
        let s = run(live([user("long job", at: 1, by: mac), reply, user("and this", at: 2, by: mac), done(), started]))
        #expect(s.views["a"]?.thinking == true)
    }

    @Test func oneReadDuringItsTurnLeavesThePhoneAtRestAfterIt() {
        let s = run(live([user("long job", at: 1, by: mac), step, user("and this", at: 2, by: mac), stepDone, done(), started]))
        #expect(s.views["a"]?.thinking == false)
    }

    // As the Mac's window counts it, which is what sends one again.
    @Test func aStepThatFailedWasReadAlongWithAndOneAStopCutOffWasnt() {
        let failed = RemoteEvent.toolFinished(.init(isError: true, toolUseId: "t1"))
        let read = run(live([user("long job", at: 1, by: mac), step, user("and this", at: 2, by: mac), failed, done(), started]))
        #expect(read.views["a"]?.thinking == false)
        let cut = run(live([user("long job", at: 1, by: mac), step, user("and this", at: 2, by: mac), .turnStopping, failed, done(error: true), started]))
        #expect(cut.views["a"]?.thinking == true)
    }

    // As on the Mac, where it goes again or back to the box: here it is no longer shown as sent.
    @Test func whatItsClaudeNeverReadLeavesTheChatWithIt() {
        for went in [gone, newClaude] {
            let s = run(live([user("long job", at: 1, by: mac), step, user("and this", at: 2, by: mac), user("a photo", at: 3, by: "phone-1:x", images: 1), went]))
            #expect(texts(s) == ["long job"])
        }
        // After a Stop too, whether or not the stopped turn had ended.
        for ending in [[gone], [done(error: true), gone]] {
            let s = run(live([user("long job", at: 1, by: mac), step, user("and this", at: 2, by: mac), .turnStopping] + ending))
            #expect(texts(s) == ["long job"])
        }
    }

    // The Mac keeps web Claude's where it is and never sends it again.
    @Test func webClaudesWorkStaysWhereItIs() {
        let s = run(live([user("long job", at: 1, by: mac), step, user("tidy the docs", at: 2, by: "web-claude"), gone]))
        #expect(texts(s) == ["long job", "tidy the docs"])
    }

    // A post-hook is Lantern's own message, sent while the turn's end is held: the Mac draws it as a note and keeps it.
    @Test func aPostHookStaysWhereItIs() {
        let s = run(live([user("long job", at: 1, by: mac), step, user("Save what you learned.", at: 2, by: "lantern"), gone]))
        #expect(texts(s) == ["long job", "Save what you learned."])
    }

    @Test func whatWasTakenUpAsATurnStays() {
        let s = run(live([user("long job", at: 1, by: mac), reply, user("and this", at: 2, by: mac), done(), started, gone]))
        #expect(texts(s) == ["long job", "and this"])
    }

    @Test func aStartWithNothingWaitingIsNoWork() {
        let s = run(live([user("long job", at: 1, by: mac), done(), started]))
        #expect(s.views["a"]?.thinking == false)
    }

    @Test func aMessageTheMacSendsAgainAfterItsClaudeWentIsDrawnOnce() {
        for went in [gone, newClaude] {
            let s = run(live([user("long job", at: 1, by: mac), step, user("and this", at: 2, by: mac), went, user("and this", at: 5, by: mac)]))
            #expect(texts(s) == ["long job", "and this"])
        }
        // With what else waited, as one message.
        let joined = run(live([user("long job", at: 1, by: mac), step, user("and this", at: 2, by: mac), gone, user("and this\n\nlater", at: 5, by: mac)]))
        #expect(texts(joined) == ["long job", "and this\n\nlater"])
    }

    @Test func oneThatWasReadAndSentAgainByThePersonIsTwo() {
        let s = run(live([user("long job", at: 1, by: mac), step, user("and this", at: 2, by: mac), stepDone, gone, user("and this", at: 5, by: mac)]))
        #expect(texts(s) == ["long job", "and this", "and this"])
    }

    @Test func aNewClaudeOrASleepTakesAStopWithIt() {
        for went in [newClaude, .asleep(.init(asleep: true))] {
            let s = run(live([user("long job", at: 1, by: mac), .turnStopping, went, user("again", at: 2, by: mac), done(error: true, result: "boom")]))
            guard case let .turn(t)? = items(s).last(where: { $0.kind == .turn }) else { Issue.record("no turn"); return }
            #expect(t.isError && !t.stopped)
            #expect(s.views["a"]?.stopping == false)
        }
    }

    @Test func aFailureAfterTheStopIsOverIsAFailureAgain() {
        let s = run(live([
            .turnStopping,
            done(error: true, result: "interrupted"),
            user("again", at: 2),
            .toolStarted(.init(name: "Bash", summary: "npm test", toolUseId: "t2")),
            .toolFinished(.init(isError: true, toolUseId: "t2")),
        ]))
        guard case let .step(step)? = items(s).first(where: { $0.kind == .step }) else { Issue.record("no step"); return }
        #expect(step.isError)
    }
}

@Suite("The post-hook")
struct HookTests {
    private let hook = RemoteEvent.hookTurn(.init(text: "Update the brain if needed"))

    @Test func marksWhereTheHooksTurnBeginsOnceAfterTheAnswer() {
        let s = run(live(Array(turn.prefix(5)) + [hook, hook, .assistantText(.init(blockId: "h1", text: "Updated."))]))
        #expect(items(s).map(\.kind) == [.user, .assistant, .hook, .assistant])
        #expect(items(s)[2] == .hook(HookItem(id: "hook-u-1-ship it", text: "Update the brain if needed")))
    }

    @Test func keepsTheFirstHooksPlaceWhenASecondComesInTheSameTurn() {
        let stop = RemoteEvent.hookTurn(.init(text: "Before you finish: save it."))
        let s = run(live(Array(turn.prefix(5)) + [stop, .assistantText(.init(blockId: "h1", text: "Saved.")), hook, .assistantText(.init(blockId: "h2", text: "Nothing more."))]))
        #expect(items(s).map(\.kind) == [.user, .assistant, .hook, .assistant, .assistant])
    }

    @Test func endsTheHooksOwnTurnAfterItAndKeepsTheAnswersEndWhereItWas() {
        let s = run(live(turn + [hook, .assistantText(.init(blockId: "h1", text: "Updated.")), done(800)]))
        #expect(items(s).map(\.kind) == [.user, .assistant, .step, .step, .turn, .hook, .assistant, .turn])
        let ends = items(s).compactMap { if case let .turn(t) = $0 { t.durationMs } else { nil } }
        #expect(ends == [3000, 800])
    }
}

@Suite("A compaction")
struct CompactionTests {
    @Test func typedHereGoesLikeAnyMessageThenSaysItIsCompactingAndLeavesALine() {
        var s = reduce(SyncState(), .sending(slot: "a", clientId: "m-1", text: "/compact", at: 5))
        s = reduce(s, event("a", 1, user("/compact", at: 6, by: "phone-abc:m-1")))
        guard case let .user(u) = items(s)[0] else { Issue.record("no message"); return }
        #expect(!u.sending)
        s = reduce(s, event("a", 2, .compacting))
        s = reduce(s, event("a", 3, .compacting))
        #expect(items(s).filter { $0.kind == .compact } == [.compact(CompactItem(id: "compact-local-m-1", state: .running))])
        s = reduce(s, event("a", 4, .compacted))
        s = reduce(s, event("a", 5, done(71000, result: nil)))
        #expect(items(s)[1] == .compact(CompactItem(id: "compact-local-m-1", state: .done)))
    }

    @Test func caughtUpFromHistoryIsALineAndOneTheTurnEndedWithoutStopsRunning() {
        #expect(items(reduce(SyncState(), event("a", 1, .compacted))) == [.compact(CompactItem(id: "compact-start", state: .done))])
        var s = reduce(SyncState(), event("a", 1, .compacting))
        s = reduce(s, event("a", 2, done(10, error: true, result: "Compaction failed")))
        #expect(items(s)[0] == .compact(CompactItem(id: "compact-start", state: .ended)))
    }

    @Test func inAnEarlierPageKeepsItsOwnLineNextToALaterOne() {
        let page = { (n: Int) -> [RemoteEvent] in [user("message \(n)", at: n), .compacted] }
        var s = reduce(SyncState(), reset("a", 4, page(2)))
        s = reduce(s, .earlier(slot: "a", events: page(1), hidden: 0))
        #expect(items(s).filter { $0.kind == .compact }.count == 2)
        s = reduce(s, event("a", 5, .compacted))
        #expect(Set(items(s).filter { $0.kind == .compact }.map(\.id)).count == 3)
    }
}

@Suite("A message sent from this phone")
struct SentMessageTests {
    @Test func showsAtOnceAndTheMacsCopyTakesItsPlace() {
        var s = reduce(SyncState(), .sending(slot: "a", clientId: "m-1", text: "ship it", at: 5))
        guard case let .user(sending) = items(s)[0] else { Issue.record("no message"); return }
        #expect(sending.text == "ship it" && sending.sending)
        s = reduce(s, event("a", 1, user("ship it", at: 6, by: "phone-abc:m-1")))
        #expect(items(s).count == 1)
        guard case let .user(echoed) = items(s)[0] else { Issue.record("no message"); return }
        #expect(echoed.at == 6 && echoed.sentBy == "phone-abc:m-1" && !echoed.sending)
    }

    @Test func withPhotosShowsThemAtOnceAndKeepsThemWhenTheMacsCopyTakesItsPlace() {
        var s = reduce(SyncState(), .sending(slot: "a", clientId: "m-1", text: "what is this?", at: 5, thumbs: ["file:///a.jpg", "file:///b.jpg"]))
        guard case let .user(sending) = items(s)[0] else { Issue.record("no message"); return }
        #expect(sending.sending && sending.images == 2 && sending.thumbs == ["file:///a.jpg", "file:///b.jpg"])
        s = reduce(s, event("a", 1, user("what is this?", at: 6, by: "phone-abc:m-1", images: 2)))
        #expect(items(s).count == 1)
        guard case let .user(echoed) = items(s)[0] else { Issue.record("no message"); return }
        #expect(echoed.at == 6 && echoed.images == 2 && echoed.thumbs == ["file:///a.jpg", "file:///b.jpg"] && !echoed.sending)
    }

    @Test func keepsItsPhotosWhenTheMacSendsTheChatOverAgain() {
        var s = reduce(SyncState(), .sending(slot: "a", clientId: "m-1", text: "what is this?", at: 5, thumbs: ["file:///a.jpg"]))
        s = reduce(s, event("a", 1, user("what is this?", at: 6, by: "phone-abc:m-1", images: 1)))
        // Back after a while: the Mac sends the whole chat again, and its copy only says how many pictures there were.
        s = reduce(s, .pushed(.reset(.init(done: true, events: [user("what is this?", at: 6, by: "phone-abc:m-1", images: 1)], hidden: 0, page: 0, seq: 9, slot: "a"))))
        guard case let .user(u) = items(s)[0] else { Issue.record("no message"); return }
        #expect(u.images == 1 && u.thumbs == ["file:///a.jpg"])
    }

    @Test func withNoPicturesCarriesNoCountWhetherTheMacSaysNoneOrNothing() {
        for images in [nil, 0] as [Int?] {
            let s = reduce(SyncState(), event("a", 1, user("hi", at: 1, by: "phone-abc:m-9", images: images)))
            guard case let .user(u) = items(s)[0] else { Issue.record("no message"); return }
            #expect(u.images == 0 && u.thumbs.isEmpty)
        }
    }

    @Test func isOnlyACountWhenItWasSentFromSomewhereElse() {
        let s = reduce(SyncState(), event("a", 1, user("", at: 3, by: "desktop", images: 3)))
        guard case let .user(u) = items(s)[0] else { Issue.record("no message"); return }
        #expect(u.text == "" && u.images == 3 && u.thumbs.isEmpty)
    }

    @Test func saysWhyWhenItDidntGo() {
        var s = reduce(SyncState(), .sending(slot: "a", clientId: "m-2", text: "hi", at: 1))
        s = reduce(s, .sendFailed(slot: "a", clientId: "m-2", error: "That chat isn't open on your Mac."))
        guard case let .user(u) = items(s)[0] else { Issue.record("no message"); return }
        #expect(!u.sending && u.failed == "That chat isn't open on your Mac.")
    }

    @Test func thatDidntGoKeepsSayingSoWhenTheChatIsReloaded() {
        var s = reduce(SyncState(), .sending(slot: "a", clientId: "m-4", text: "hi", at: 1))
        s = reduce(s, .sendFailed(slot: "a", clientId: "m-4", error: "Your Mac didn't answer in time."))
        s = reduce(s, reset("a", 3, []))
        #expect(items(s).count == 1)
        guard case let .user(u) = items(s)[0] else { Issue.record("no message"); return }
        #expect(u.text == "hi" && u.failed == "Your Mac didn't answer in time.")
    }

    @Test func survivesAResetThatComesBeforeItsEcho() {
        var s = reduce(SyncState(), .sending(slot: "a", clientId: "m-3", text: "hi", at: 1))
        s = reduce(s, reset("a", 3, []))
        #expect(items(s).count == 1)
    }

    /// The chat's history comes as the link is back, before what waited has gone: it waits on, in its place.
    @Test func thatWaitsForTheMacStaysWhenTheChatsHistoryComes() {
        var s = reduce(SyncState(), .held(slot: "a", clientId: "m-5", text: "on the train", at: 1))
        s = reduce(s, reset("a", 3, [user("earlier", at: 0, by: "desktop")]))
        #expect(items(s).count == 2)
        guard case let .user(u) = items(s).last else { Issue.record("no message"); return }
        #expect(u.id == "local-m-5" && u.held && u.text == "on the train")
    }

    /// Cleared on the Mac (/clear): what the Mac has goes, and what it never got from this phone stays.
    @Test func thatTheMacHasntGotStaysWhenTheConversationIsCleared() {
        var s = run([event("a", 1, user("x", at: 1))])
        s = reduce(s, .held(slot: "a", clientId: "m-6", text: "waiting", at: 2))
        s = reduce(s, .sending(slot: "a", clientId: "m-7", text: "going", at: 3))
        s = reduce(s, .sending(slot: "a", clientId: "m-8", text: "refused", at: 4))
        s = reduce(s, .sendFailed(slot: "a", clientId: "m-8", error: "No."))
        s = reduce(s, event("a", 2, .conversationReset))
        #expect(items(s).map(\.id) == ["local-m-6", "local-m-7", "local-m-8"])
    }

    /// Lantern restarted and named the chat afresh: what waited for it goes with it to its new name.
    @Test func thatWaitedMovesToTheChatsNewName() {
        var s = reduce(SyncState(), .held(slot: "s3", clientId: "m-9", text: "for the release chat", at: 1))
        s = reduce(s, event("s3", 1, user("another chat's", at: 0)))
        s = reduce(s, .moved(from: "s3", to: "s1", clientId: "m-9"))
        #expect(items(s, "s3").map(\.id) == ["u-0-another chat's"])
        guard case let .user(u) = items(s, "s1").first else { Issue.record("not moved"); return }
        #expect(u.id == "local-m-9" && u.held && u.text == "for the release chat")
        // Moved again (it was there already): one copy.
        s = reduce(s, .moved(from: "s3", to: "s1", clientId: "m-9"))
        #expect(items(s, "s1").count == 1)
    }
}

@Suite("The first message of a chat started from this phone")
struct OpeningMessageTests {
    @Test func showsFromTheMomentTheChatIsThereAndTheMacsCopyTakesItsPlaceKeepingItsRow() {
        var s = reduce(SyncState(), .sending(slot: "a", clientId: "m-1", text: "Fix the login bug", at: 5, thumbs: ["file:///a.jpg"], opening: true))
        guard case let .user(first) = items(s)[0] else { Issue.record("no message"); return }
        #expect(first.id == "local-m-1" && first.sending && first.opening)
        s = reduce(s, reset("a", 2, [user("Fix the login bug", at: 6, by: "phone-abc", images: 1)]))
        #expect(items(s).count == 1)
        guard case let .user(echoed) = items(s)[0] else { Issue.record("no message"); return }
        #expect(echoed.id == "local-m-1" && echoed.at == 6 && echoed.sentBy == "phone-abc" && echoed.thumbs == ["file:///a.jpg"] && !echoed.sending)
        s = reduce(s, event("a", 3, user("And the logout one", at: 7, by: "desktop")))
        #expect(items(s).count == 2)
    }

    @Test func isntShownTwiceWhenTheMacToldOfItBeforeTheChatWasOpenedHere() {
        var s = reduce(SyncState(), event("a", 1, user("Fix the login bug", at: 6, by: "phone-abc")))
        s = reduce(s, .sending(slot: "a", clientId: "m-1", text: "Fix the login bug", at: 5, opening: true))
        #expect(items(s).count == 1)
    }
}

@Suite("Prompts")
struct PromptTests {
    private let asked = RemoteEvent.permissionRequested(.init(input: .object(["command": .string("git push")]), requestId: "p1", toolName: "Bash"))

    private func prompt(_ item: Item?) -> PromptItem? {
        if case let .prompt(p)? = item { p } else { nil }
    }

    @Test func areOpenUntilAnsweredAndSayWhoAnswered() {
        var s = run([event("a", 1, asked)])
        #expect(s.views["a"]?.openPrompts.count == 1)
        s = run([event("a", 2, .permissionResolved(.init(allow: true, by: "desktop", requestId: "p1")))], from: s)
        #expect(s.views["a"]?.openPrompts.isEmpty == true)
        #expect(prompt(items(s)[0])?.state == .allowed && prompt(items(s)[0])?.by == "desktop")
    }

    @Test func reconcilesReplayedApprovalsAgainstTheAuthoritativePendingList() {
        let liveAsk = RemoteEvent.permissionRequested(.init(input: .object(["command": .string("git push")]), requestId: "live", toolName: "Bash"))
        var s = run([reset("a", 12, [asked, liveAsk])])
        let pending = Waiting(at: 1, chatTitle: "A chat", input: .object([:]), requestId: "live", slot: "a", toolName: "Bash")
        s = reduce(s, .waiting([pending], observed: ["a": ["p1", "live"]]))
        #expect(prompt(items(s)[0])?.state == .withdrawn && prompt(items(s)[0])?.by == nil)
        #expect(s.views["a"]?.openPrompts.map(\.id) == ["live"])
        s = reduce(s, event("a", 13, .permissionResolved(.init(allow: true, by: "desktop", requestId: "p1"))))
        #expect(prompt(items(s)[0])?.state == .allowed && prompt(items(s)[0])?.by == "desktop")
    }

    @Test func doesNotDismissANewLiveApprovalUsingAnOlderPendingListResponse() {
        let s = run([reset("a", 12, []), event("a", 13, asked)])
        let next = reduce(s, .waiting([], observed: ["a": []]))
        #expect(next.views["a"]?.openPrompts.map(\.id) == ["p1"])
    }

    @Test func aPromptTheMacStillListsIsOpenAgainInItsChatAfterARaceWithdrewIt() {
        // The phone asked what waits just before the Mac had it in its list: the chat's card was taken as withdrawn.
        var s = run([reset("a", 12, []), event("a", 13, asked)])
        s = reduce(s, .waiting([], observed: ["a": ["p1"]]))
        #expect(s.views["a"]?.openPrompts.isEmpty == true)
        let pending = Waiting(at: 1, chatTitle: "A chat", input: .object(["command": .string("ls")]), requestId: "p1", slot: "a", toolName: "Bash")
        s = reduce(s, .waiting([pending], observed: ["a": []]))
        #expect(s.views["a"]?.openPrompts.map(\.id) == ["p1"])
    }

    @Test func aPromptTheMacListsThatTheChatNeverHeardOfIsAskedInIt() {
        var s = run([reset("a", 12, [])])
        let question = Waiting(at: 1, input: .object(["questions": .array([])]), requestId: "q1", slot: "a", toolName: "AskUserQuestion")
        s = reduce(s, .waiting([question], observed: ["a": []]))
        #expect(s.views["a"]?.openPrompts.map(\.id) == ["q1"])
        #expect(s.views["a"]?.openPrompts.first?.toolName == "AskUserQuestion")
        // A chat the phone hasn't opened gets nothing made up for it: it hears all of it when it is opened.
        #expect(s.views["b"] == nil)
        // An answered one stays answered, whatever an older list says.
        s = reduce(s, event("a", 13, .permissionResolved(.init(allow: true, by: "phone-1", requestId: "q1"))))
        s = reduce(s, .waiting([question], observed: ["a": []]))
        #expect(prompt(items(s)[0])?.state == .allowed)
    }

    @Test func doesNotReopenAnAnsweredApprovalWhenLoadingOverlappingEarlierHistory() {
        let s = run([event("a", 1, asked), event("a", 2, .permissionResolved(.init(allow: true, by: "desktop", requestId: "p1")))])
        let next = reduce(s, .earlier(slot: "a", events: [asked], hidden: 0))
        #expect(next.views["a"]?.openPrompts.isEmpty == true)
        #expect(prompt(items(next)[0])?.state == .allowed && prompt(items(next)[0])?.by == "desktop")
    }

    @Test func rememberWhatThisPhoneAnsweredAQuestionWith() {
        var s = run([event("a", 1, asked), event("a", 2, .permissionResolved(.init(allow: true, by: "phone-1", requestId: "p1")))])
        s = reduce(s, .answeredWith(slot: "a", requestId: "p1", text: "Stable"))
        #expect(prompt(items(s)[0])?.state == .allowed && prompt(items(s)[0])?.answer == "Stable")
        #expect(reduce(s, .answeredWith(slot: "zzz", requestId: "p1", text: "x")) == s)
        #expect(prompt(items(reduce(s, .answeredWith(slot: "a", requestId: "nope", text: "x")))[0])?.answer == "Stable")
    }

    @Test func closeWhenClaudeStopsAskingOrANewClaudeStarts() {
        #expect(prompt(items(run([event("a", 1, asked), event("a", 2, .permissionWithdrawn(.init(requestId: "p1")))]))[0])?.state == .withdrawn)
        #expect(run([event("a", 1, asked), event("a", 2, .sessionEnded(.init(code: 1)))]).views["a"]?.openPrompts.isEmpty == true)
        #expect(run([event("a", 1, asked), event("a", 2, .sessionStarted(.init(sessionId: "s")))]).views["a"]?.openPrompts.isEmpty == true)
    }

    @Test func leaveTheHomeScreensStackWhenTheyreSettledOldestFirst() {
        let w = { (slot: String, id: String, at: Int) in Waiting(at: at, input: .object([:]), requestId: id, slot: slot, toolName: "Bash") }
        var s = reduce(SyncState(), .waiting([w("a", "p2", 9), w("a", "p1", 3), w("b", "q", 5)], observed: [:]))
        #expect(s.waiting.map(\.requestId) == ["p1", "q", "p2"])
        s = run([event("a", 1, .permissionResolved(.init(allow: false, by: "desktop", requestId: "p1")))], from: s)
        #expect(s.waiting.map(\.requestId) == ["q", "p2"])
        s = run([event("b", 1, .sessionEnded(.init(code: nil)))], from: s)
        #expect(s.waiting.map(\.requestId) == ["p2"])
    }

    @Test func whatOnlyTheMacCanAnswerIsSaidOnce() {
        let what = "Builder wants to merge its branch."
        let s = run([event("a", 1, .needsDesktop(.init(what: what))), event("a", 2, .needsDesktop(.init(what: what)))])
        #expect(items(s) == [.desktop(DesktopItem(id: "desktop-\(what)", what: what))])
    }
}

@Suite("The Mac")
struct MacTests {
    @Test func restartingMakesEveryFollowedChatStartOverFrom0() {
        var s = run([.welcome(epoch: 1), event("a", 50, .thinking)])
        #expect(s.views["a"]?.seq == 50)
        s = reduce(s, .welcome(epoch: 2))
        #expect(s.views["a"]?.seq == 0)
        s = reduce(s, event("a", 1, .assistantText(.init(blockId: "n", text: "after the restart"))))
        #expect(items(s).contains { $0.kind == .assistant })
    }

    @Test func theSameMacSayingHelloAgainKeepsTheNumbers() {
        let s = run([.welcome(epoch: 1), event("a", 5, .thinking), .welcome(epoch: 1)])
        #expect(s.views["a"]?.seq == 5)
    }

    @Test func keepsTheChatListAsTheMacLastSentIt() {
        let chat = RemoteChat(activeAt: 1, lastSeq: 3, project: "lantern", slot: "a", status: .needsYou, title: "Release")
        let s = reduce(SyncState(), .pushed(.chats(.init(chats: [chat]))))
        #expect(s.chats.first?.slot == "a" && s.chats.first?.status == .needsYou)
    }

    @Test func aConversationClearedOnTheMacIsClearedHere() {
        let s = run([event("a", 1, user("x", at: 1)), event("a", 2, .conversationReset)])
        #expect(items(s).isEmpty)
    }
}

@Suite("A command started from this phone's terminal")
struct ShellTests {
    private let id = "ph-abcd1234"
    private var started: RemoteEvent { .shellStarted(.init(command: "git status", id: id)) }

    private func shell(_ item: Item?) -> ShellItem? {
        if case let .shell(s)? = item { s } else { nil }
    }

    @Test func isACardThatFillsWithWhatItPrintsAndEndsWithItsExitCode() {
        var s = run([event("a", 1, started), event("a", 2, .shellOutput(.init(id: id, text: "On branch "))), event("a", 3, .shellOutput(.init(id: id, text: "main\n")))])
        #expect(items(s) == [.shell(ShellItem(id: id, command: "git status", output: "On branch main\n", status: .running, code: nil, secret: false))])
        s = run([event("a", 4, .shellDone(.init(code: 0, id: id, stopped: false)))], from: s)
        #expect(shell(items(s)[0])?.status == .done && shell(items(s)[0])?.code == 0)
        let failed = run([event("b", 1, started), event("b", 2, .shellDone(.init(code: 2, id: id, stopped: false)))])
        #expect(shell(items(failed, "b")[0])?.status == .failed && shell(items(failed, "b")[0])?.code == 2)
        let stopped = run([event("c", 1, started), event("c", 2, .shellDone(.init(code: nil, id: id, stopped: true)))])
        #expect(shell(items(stopped, "c")[0])?.status == .stopped)
    }

    @Test func knowsWhenItReadsASecretUntilItEnds() {
        var s = run([event("a", 1, started), event("a", 2, .shellSecret(.init(id: id, secret: true)))])
        #expect(shell(items(s)[0])?.secret == true)
        s = run([event("a", 3, .shellSecret(.init(id: id, secret: false)))], from: s)
        #expect(shell(items(s)[0])?.secret == false)
        s = run([event("a", 4, .shellSecret(.init(id: id, secret: true))), event("a", 5, .shellDone(.init(code: 0, id: id, stopped: false)))], from: s)
        #expect(shell(items(s)[0])?.secret == false)
    }

    @Test func isOneCardKeepsOnlyTheEndOfAHugeOutputAndIgnoresOutputForAnotherCommand() {
        let big = String(repeating: "x", count: 70000)
        let s = run([event("a", 1, started), event("a", 2, .shellOutput(.init(id: id, text: big))), event("a", 3, .shellOutput(.init(id: id, text: "END"))), event("a", 4, .shellOutput(.init(id: "ph-other123", text: "nowhere")))])
        #expect(items(s).count == 1)
        let out = shell(items(s)[0])?.output ?? ""
        #expect(out.count <= 60000)
        #expect(out.hasSuffix("END"))
        let again = run([reset("a", 9, [started, .shellOutput(.init(id: id, text: "hi\n"))])], from: s)
        #expect(items(again).count == 1)
        #expect(shell(items(again)[0])?.output == "hi\n")
    }
}

@Suite("The commands, plan, context and usage a Mac with extras sends")
struct ExtrasTests {
    private let todos = RemoteEvent.todos(.init(items: [RemoteTodo(activeForm: "Doing A", content: "A", status: "pending")]))
    private let commands = RemoteEvent.commands(.init(commands: [RemoteCommand(argumentHint: "", description: "Review", name: "review")]))
    private func context(_ tokens: Int, _ window: Int?) -> RemoteEvent { .context(.init(tokens: tokens, window: window)) }

    @Test func areKeptOnTheChatAsLastSaidAndThePlanAndContextGoWithTheConversation() {
        let s = run([event("a", 1, commands), event("a", 2, todos), event("a", 3, context(50000, 200_000))])
        #expect(s.views["a"]?.commands.map(\.name) == ["review"])
        #expect(s.views["a"]?.todos.map(\.content) == ["A"])
        #expect(s.views["a"]?.context == ContextUse(tokens: 50000, window: 200_000))
        #expect(items(s).isEmpty)
        let cleared = run([event("a", 4, .conversationReset)], from: s)
        #expect(cleared.views["a"]?.todos.isEmpty == true && cleared.views["a"]?.context == nil)
    }

    @Test func keepTheWindowLastToldWhenAnEventDoesntSayItAndTakeTheOneATurnsResultSays() {
        var s = run([event("a", 1, context(50000, 200_000)), event("a", 2, context(60000, nil))])
        #expect(s.views["a"]?.context == ContextUse(tokens: 60000, window: 200_000))
        s = run([event("a", 3, done(window: 1_000_000))], from: s)
        #expect(s.views["a"]?.context == ContextUse(tokens: 60000, window: 1_000_000))
        #expect(run([event("b", 1, done(window: 200_000))]).views["b"]?.context == nil)
    }

    @Test func keepWhatRunsInTheBackgroundUntilTheChatsClaudeEndsOrSleeps() {
        let background = { (tasks: [String]) in RemoteEvent.background(.init(tasks: tasks)) }
        var s = run([event("a", 1, background(["npm run dev", "cargo watch"]))])
        #expect(s.views["a"]?.background == ["npm run dev", "cargo watch"])
        #expect(items(s).isEmpty)
        s = run([event("a", 2, background(["cargo watch"]))], from: s)
        #expect(s.views["a"]?.background == ["cargo watch"])
        #expect(run([event("a", 3, .asleep(.init(asleep: true)))], from: s).views["a"]?.background == [])
        #expect(run([event("a", 3, .asleep(.init(asleep: false)))], from: s).views["a"]?.background == ["cargo watch"])
        #expect(run([event("a", 3, .sessionEnded(.init(code: 0)))], from: s).views["a"]?.background == [])
    }

    @Test func stayThroughACatchUpThatStartsTheChatOverAndComeAgainWithIt() {
        let hi = user("hi", at: 1)
        let s = run([event("a", 1, commands), reset("a", 9, [hi])])
        #expect(s.views["a"]?.commands.map(\.name) == ["review"])
        let again = run([reset("a", 12, [hi, todos, context(70000, 200_000)])], from: s)
        #expect(again.views["a"]?.todos.map(\.content) == ["A"])
        #expect(again.views["a"]?.context == ContextUse(tokens: 70000, window: 200_000))
    }

    @Test func leaveAChatAsItIsForAnEventOfAKindThisAppDoesntKnow() {
        let s = run([event("a", 1, user("hi", at: 1))])
        let next = run([event("a", 2, .unknown("from_a_newer_mac"))], from: s)
        #expect(items(next) == items(s))
        #expect(next.views["a"]?.seq == 2)
    }

    @Test func makeTheAccountsUsageTheAppsAndIgnoreAMessageItDoesntKnow() {
        let plan = SyncAction.pushed(.plan(.init(resetsAt: 99, status: "allowed", used: 0.4)))
        #expect(run([plan]).plan == PlanUsage(used: 0.4, resetsAt: 99, status: "allowed"))
        let withWeek = SyncAction.pushed(.plan(.init(resetsAt: 99, status: "allowed", used: 0.4, weekResetsAt: 777, weekUsed: 0.25)))
        #expect(run([withWeek]).plan == PlanUsage(used: 0.4, resetsAt: 99, status: "allowed", week: .init(used: 0.25, resetsAt: 777)))
        #expect(run([withWeek, plan]).plan?.week == nil)
        let before = run([plan])
        #expect(reduce(before, .pushed(.unknown("from_a_newer_mac"))) == before)
    }

    @Test func keepWhetherTheDefaultLoginIsUnseenWithTheOtherAccounts() {
        let work = RemoteAccountPlan(id: "work", name: "Work", resetsAt: 7, used: 0.6, weekResetsAt: 900, weekUsed: 0.86)
        let plan = run([.pushed(.plan(.init(accounts: [work], defaultUnseen: true, status: "", used: 0)))]).plan
        #expect(plan?.defaultUnseen == true)
        #expect(plan?.accounts == [work])
        #expect(run([.pushed(.plan(.init(resetsAt: 99, status: "allowed", used: 0.4)))]).plan?.defaultUnseen == false)
    }

    @Test func keepProviderSnapshotsApartFromClaudesAndClearThemForANewMacRun() {
        let usage = ProviderUsage(provider: "codex", updatedAt: 10, windows: [UsageWindow(label: "5 hours", minutes: 300, resetsAt: nil, used: 0.2)])
        let before = run([.pushed(.plan(.init(status: "rejected", used: 1))), .pushed(.providerUsage(.init(usage: [usage])))])
        #expect(before.plan?.used == 1)
        #expect(before.providerUsage["codex"]?.windows.first?.used == 0.2)
        let after = reduce(before, .welcome(epoch: 999))
        #expect(after.plan == nil)
        #expect(after.providerUsage.isEmpty)
    }
}

@Suite("When each working chat started")
struct WorkingSinceTests {
    private func chat(_ slot: String, _ status: ChatStatus, _ activeAt: Int) -> RemoteChat {
        RemoteChat(activeAt: activeAt, lastSeq: 0, slot: slot, status: status)
    }

    private func list(_ chats: RemoteChat...) -> SyncAction {
        .pushed(.chats(.init(chats: chats)))
    }

    @Test func isWhenTheChatWasFirstSeenWorkingAndHoldsAsItsActivityMovesOn() {
        let s = run([list(chat("a", .working, 100), chat("b", .idle, 50)), list(chat("a", .working, 400), chat("b", .working, 410)), list(chat("a", .working, 900), chat("b", .working, 950))])
        #expect(s.workingSince == ["a": 100, "b": 410])
    }

    @Test func startsAgainForAChatThatStoppedAndWorksAnewAndForgetsOneNoLongerListed() {
        let s = run([list(chat("a", .working, 100), chat("gone", .working, 120)), list(chat("a", .idle, 200)), list(chat("a", .working, 700))])
        #expect(s.workingSince == ["a": 700])
    }
}

/// What a chat's rows say, to compare the order of two views of one conversation.
private func rows(_ s: SyncState, _ slot: String = "a") -> [String] {
    items(s, slot).map {
        switch $0 {
        case let .user(u): u.text
        case let .assistant(a): "> \(a.text)"
        case let .step(step): "step \(step.id)"
        case .turn: "end"
        case .hook: "hook"
        case .prompt: "prompt"
        default: "\($0.kind)"
        }
    }
}

@Suite("A phone that hears the Mac late")
struct LateTests {
    /// Three messages from the phone, each answered in a turn of its own, the first turn followed by a post-hook.
    private let told: [RemoteEvent] = [
        user("one", at: 1, by: "phone-1:m-1"),
        .sessionStarted(.init(sessionId: "s")),
        .toolStarted(.init(name: "Bash", summary: "ls", toolUseId: "t1")),
        .toolFinished(.init(isError: false, toolUseId: "t1")),
        .assistantText(.init(blockId: "a1", text: "Answer one.")),
        .hookTurn(.init(text: "Save what you learned.")),
        .sessionStarted(.init(sessionId: "s")),
        .assistantText(.init(blockId: "h1", text: "Saved.")),
        done(10),
        user("two", at: 2, by: "phone-1:m-2"),
        .sessionStarted(.init(sessionId: "s")),
        .assistantText(.init(blockId: "a2", text: "Answer two.")),
        done(20),
        user("three", at: 3, by: "phone-1:m-3"),
    ]

    private func sent(_ n: Int, _ text: String) -> [SyncAction] {
        [.sending(slot: "a", clientId: "m-\(n)", text: text, at: n), .sent(slot: "a", clientId: "m-\(n)", since: 0)]
    }

    /// The order after the phone has been told the first `count` events: what was told as a chat opened afresh shows it,
    /// then what the Mac hasn't told of yet, in the order it was sent.
    private func expected(_ count: Int, of mine: [String]) -> [String] {
        let reopened = rows(run([reset("a", count, Array(told.prefix(count)))]))
        return reopened + mine.filter { !reopened.contains($0) }
    }

    @Test func showsTheChatInTheOrderItHappenedOnceItCatchesUp() {
        // The phone sends all three and hears nothing until then.
        var s = run(sent(1, "one") + sent(2, "two") + sent(3, "three"))
        #expect(rows(s) == ["one", "two", "three"])
        for (i, e) in told.enumerated() {
            s = reduce(s, event("a", i + 1, e))
            #expect(rows(s) == expected(i + 1, of: ["one", "two", "three"]), "after event \(i + 1)")
        }
        #expect(rows(s) == ["one", "step t1", "> Answer one.", "hook", "> Saved.", "end", "two", "> Answer two.", "end", "three"])
        #expect(items(s).map(\.id) == items(run([reset("a", told.count, told)])).map(\.id))
    }

    @Test func showsTheSameOrderWhenItHeardEachTurnAsItRan() {
        var s = run(sent(1, "one"))
        for (i, e) in told.enumerated() {
            if i == 9 { s = run(sent(2, "two"), from: s) }
            if i == 13 { s = run(sent(3, "three"), from: s) }
            s = reduce(s, event("a", i + 1, e))
        }
        #expect(rows(s) == rows(run([reset("a", told.count, told)])))
    }

    @Test func showsTheSameOrderWhenTheMacSendsTheChatAfreshBeforeAnyWasAnswered() {
        var s = run([.sending(slot: "a", clientId: "m-1", text: "one", at: 1), .sending(slot: "a", clientId: "m-2", text: "two", at: 2), .sending(slot: "a", clientId: "m-3", text: "three", at: 3)])
        s = reduce(s, reset("a", told.count, told))
        #expect(rows(s) == rows(run([reset("a", told.count, told)])))
    }

    @Test func keepsAMessageTheMacNeverGotUnderWhatTheMacTells() {
        var s = run([.sending(slot: "a", clientId: "m-9", text: "lost", at: 1), .sendFailed(slot: "a", clientId: "m-9", error: "Your Mac didn't answer in time.")])
        s = run(live(Array(told.prefix(5))), from: s)
        #expect(rows(s) == ["one", "step t1", "> Answer one.", "lost"])
    }

    @Test func dropsTheClearThatClearedTheChatSinceTheMacTellsOfNoCopyOfIt() {
        var s = run([event("a", 1, told[0]), .sending(slot: "a", clientId: "m-8", text: "/clear", at: 8)])
        s = reduce(s, event("a", 2, .conversationReset))
        s = reduce(s, .sent(slot: "a", clientId: "m-8", since: 0))
        #expect(items(s).isEmpty)
    }

    @Test func asksWhatWaitsAboveAMessageTheMacHasntGot() {
        var s = run([reset("a", 1, [told[0]]), .held(slot: "a", clientId: "m-9", text: "later", at: 9)])
        s = reduce(s, .waiting([Waiting(at: 2, requestId: "p1", slot: "a", toolName: "Bash")], observed: [:]))
        #expect(rows(s) == ["one", "prompt", "later"])
    }
}

/// What is pushed while a chat is open includes a reply's pieces as they stream; what is saved, and read when the chat is
/// opened again, has each reply whole and where it began. Both must give the same rows in the same order: the Mac's, where a
/// message claude didn't read in the turn it was sent in sits under that turn's end.
@Suite("A chat reads the same open as opened again")
struct ParityTests {
    private static let started = RemoteEvent.sessionStarted(.init(sessionId: "s"))
    private static func piece(_ id: String, _ text: String) -> RemoteEvent { .textDelta(.init(blockId: id, text: text)) }
    private static func said(_ id: String, _ text: String) -> RemoteEvent { .assistantText(.init(blockId: id, text: text)) }
    private static let step = RemoteEvent.toolStarted(.init(name: "Bash", summary: "ls", toolUseId: "t1"))
    private static let stepDone = RemoteEvent.toolFinished(.init(isError: false, toolUseId: "t1"))
    private static func mine(_ n: Int, _ text: String) -> RemoteEvent { user(text, at: n, by: "phone-1:m-\(n)") }

    private func open(_ events: [RemoteEvent], from: SyncState = SyncState(), after: Int = 0) -> SyncState {
        run(events.enumerated().map { event("a", after + $0.offset + 1, $0.element) }, from: from)
    }

    /// `pushed` as the Mac pushes it, `saved` as it keeps it: both read as `expected`, and so does opening the chat at any point
    /// and hearing the rest live.
    private func same(_ pushed: [RemoteEvent], _ saved: [RemoteEvent], _ expected: [String], sourceLocation: SourceLocation = #_sourceLocation) {
        #expect(rows(open(pushed)) == expected, "heard live", sourceLocation: sourceLocation)
        #expect(rows(run([reset("a", saved.count, saved)])) == expected, "opened again", sourceLocation: sourceLocation)
        for k in 1 ..< saved.count {
            let joined = open(Array(saved.dropFirst(k)), from: run([reset("a", k, Array(saved.prefix(k)))]), after: k)
            #expect(rows(joined) == expected, "opened after \(k) events", sourceLocation: sourceLocation)
        }
    }

    @Test func aMessageSentDuringAReplyGoesUnderThatTurn() {
        let one = Self.mine(1, "one"), two = Self.mine(2, "two")
        same(
            [one, Self.started, Self.piece("a1", "Answer "), two, Self.piece("a1", "one."), Self.said("a1", "Answer one."), done(10), Self.started, Self.said("a2", "Answer two."), done(20)],
            [one, Self.started, Self.said("a1", "Answer one."), two, done(10), Self.started, Self.said("a2", "Answer two."), done(20)],
            ["one", "> Answer one.", "end", "two", "> Answer two.", "end"]
        )
    }

    @Test func severalSentDuringAReplyGoUnderItTogetherInTheirOrder() {
        let one = Self.mine(1, "one"), two = Self.mine(2, "two"), three = user("three", at: 3, by: "desktop")
        same(
            [one, Self.started, Self.piece("a1", "Answer "), two, three, Self.said("a1", "Answer one."), done(10), Self.started, Self.said("a2", "Both."), done(20)],
            [one, Self.started, Self.said("a1", "Answer one."), two, three, done(10), Self.started, Self.said("a2", "Both."), done(20)],
            ["one", "> Answer one.", "end", "two", "three", "> Both.", "end"]
        )
    }

    @Test func aMessageReadWithAStepStaysWhereItWasRead() {
        let one = Self.mine(1, "one"), two = Self.mine(2, "two")
        let events = [one, Self.started, Self.step, two, Self.stepDone, Self.said("a1", "Both."), done(10)]
        same(events, events, ["one", "step t1", "two", "> Both.", "end"])
    }

    /// The Mac tells of the post-hook before the turn it held ends, so what waited goes above the hook's line.
    @Test func aMessageWaitingWhenAPostHookRunsGoesAboveIt() {
        let one = Self.mine(1, "one"), two = Self.mine(2, "two")
        let events = [one, Self.started, Self.step, two, Self.said("a1", "Answer one."), .hookTurn(.init(text: "Save.")), Self.started, Self.said("h1", "Saved."), done(10)]
        same(events, events, ["one", "step t1", "> Answer one.", "two", "hook", "> Saved.", "end"])
    }

    @Test func aMessageSentAsATurnWasStoppedGoesUnderIt() {
        let one = Self.mine(1, "one"), two = Self.mine(2, "two")
        same(
            [one, Self.started, Self.piece("a1", "Half"), two, .turnStopping, Self.said("a1", "Half"), done(10, error: true), Self.started, Self.said("a2", "Two."), done(20)],
            [one, Self.started, Self.said("a1", "Half"), two, .turnStopping, done(10, error: true), Self.started, Self.said("a2", "Two."), done(20)],
            ["one", "> Half", "end", "two", "> Two.", "end"]
        )
    }

    /// Sent after a turn ended and before the next one started: the one that waited goes first.
    @Test func aMessageSentBetweenTurnsKeepsItsPlaceBehindOneThatWaited() {
        let one = Self.mine(1, "one"), two = Self.mine(2, "two"), three = Self.mine(3, "three")
        let events = [one, Self.started, Self.step, two, done(10), three, Self.started, Self.said("a2", "Both."), done(20)]
        same(events, events, ["one", "step t1", "end", "two", "three", "> Both.", "end"])
    }

    /// The chat is put to sleep with a message claude never read: it leaves the chat, as on the Mac.
    @Test func aChatPutToSleepAndWokenReadsTheSame() {
        let one = Self.mine(1, "one"), two = Self.mine(2, "two"), three = Self.mine(3, "three")
        let events = [one, Self.started, Self.step, two, .asleep(.init(asleep: true)), .asleep(.init(asleep: false)), three, Self.started, Self.said("a3", "Three."), done(30)]
        same(events, events, ["one", "step t1", "three", "> Three.", "end"])
    }

    @Test func aChatClearedMidTurnReadsTheSame() {
        let one = Self.mine(1, "one"), two = Self.mine(2, "two"), three = Self.mine(3, "three")
        let events = [one, Self.started, Self.step, two, .conversationReset, three, Self.started, Self.said("a3", "Three."), done(30)]
        same(events, events, ["three", "> Three.", "end"])
    }

    /// This phone's own message, still on its way while the turn it was written during goes on and ends.
    @Test func thisPhonesMessageLandsInTheSamePlaceWhenItsEchoComes() {
        let one = Self.mine(1, "one")
        var s = open([one, Self.started, Self.piece("a1", "Answer ")])
        s = run([.sending(slot: "a", clientId: "m-2", text: "two", at: 2)], from: s)
        s = open([Self.piece("a1", "one."), Self.mine(2, "two"), Self.said("a1", "Answer one."), done(10), Self.started], from: s, after: 3)
        #expect(rows(s) == ["one", "> Answer one.", "end", "two"])
    }
}

@Suite("A reply's highlights card")
struct HighlightsCardTests {
    private static func card(_ headline: String) -> Highlights { Highlights(headline: headline, lines: [], more: 0) }
    private static func shown(_ id: String, _ headline: String) -> RemoteEvent { .highlights(.init(blockId: id, card: card(headline))) }
    private static func piece(_ id: String, _ text: String) -> RemoteEvent { .textDelta(.init(blockId: id, text: text)) }
    private static func said(_ id: String, _ text: String) -> RemoteEvent { .assistantText(.init(blockId: id, text: text)) }

    private func replies(_ events: [RemoteEvent]) -> [AssistantItem] {
        let s = run(events.enumerated().map { event("a", $0.offset + 1, $0.element) })
        return (s.views["a"]?.items ?? []).compactMap { if case let .assistant(a) = $0 { a } else { nil } }
    }

    /// The card is the first of the reply to come, its words follow, and the whole text keeps it.
    @Test func comesAheadOfTheWordsAndStaysWithThem() {
        let card = Self.card("Built.")
        #expect(replies([Self.shown("b", "Built.")]) == [AssistantItem(id: "b", text: "", streaming: true, highlights: card)])
        #expect(replies([Self.shown("b", "Built."), Self.piece("b", "The "), Self.piece("b", "rest")]) == [AssistantItem(id: "b", text: "The rest", streaming: true, highlights: card)])
        let ended = [Self.shown("b", "Built."), Self.piece("b", "The rest"), Self.shown("b", "Built."), Self.said("b", "The rest.")]
        #expect(replies(ended) == [AssistantItem(id: "b", text: "The rest.", streaming: false, highlights: card)])
    }

    /// A chat opened again has the card and the whole text, no pieces.
    @Test func isThereWhenTheChatIsOpenedAgain() {
        #expect(replies([Self.shown("b", "Built."), Self.said("b", "The rest.")]) == [AssistantItem(id: "b", text: "The rest.", streaming: false, highlights: Self.card("Built."))])
    }

    @Test func aMacThatSendsNoneLeavesTheReplyWhole() {
        #expect(replies([Self.piece("b", "Yes"), Self.said("b", "Yes.")]) == [AssistantItem(id: "b", text: "Yes.", streaming: false)])
    }

    /// A block's id may be used again by a later reply, which has not the earlier one's card.
    @Test func isNotCarriedToAnotherReplyUnderTheSameId() {
        let events = [Self.shown("b", "Built."), Self.said("b", "The rest."), Self.said("b", "Something else.")]
        #expect(replies(events) == [AssistantItem(id: "b", text: "Something else.", streaming: false)])
    }

    @Test func itsFirstPieceSetsTheChatAtWork() {
        let s = run([event("a", 1, .thinking), event("a", 2, Self.shown("b", "Built."))])
        #expect(s.views["a"]?.running == true)
        #expect(s.views["a"]?.thinking == false)
    }
}

@Suite("A reply with a widget in it")
struct WidgetReplyTests {
    private static func words(_ text: String) -> ReplyPart { ReplyPart(text: text) }
    private static func view(_ source: String, done: Bool = true, words: String = "**Week**\n\n") -> ReplyPart {
        ReplyPart(text: done ? words : "", widget: Widget(done: done, source: source, title: "Week"))
    }
    private static func laid(_ id: String, _ parts: [ReplyPart]) -> RemoteEvent { .widgets(.init(blockId: id, parts: parts)) }
    private static func piece(_ id: String, _ text: String) -> RemoteEvent { .textDelta(.init(blockId: id, text: text)) }
    private static func said(_ id: String, _ text: String) -> RemoteEvent { .assistantText(.init(blockId: id, text: text)) }

    private func reply(_ events: [RemoteEvent]) -> AssistantItem? {
        let s = run(events.enumerated().map { event("a", $0.offset + 1, $0.element) })
        return items(s).compactMap { if case let .assistant(a) = $0 { a } else { nil } }.last
    }

    /// The layout comes while the widget is written, then its words, then the whole text, which keeps it.
    @Test func comesWithTheReplyAndStaysWithItsWholeText() {
        let writing = [Self.piece("b", "Here it is.\n\n"), Self.laid("b", [Self.words("Here it is.\n\n"), Self.view("<p>1</p>", done: false)])]
        #expect(reply(writing)?.parts == [Self.words("Here it is.\n\n"), Self.view("<p>1</p>", done: false)])
        let closed = writing + [Self.laid("b", [Self.words("Here it is.\n\n"), Self.view("<p>12</p>")]), Self.piece("b", "**Week**\n\n")]
        let whole = reply(closed + [Self.said("b", "Here it is.\n\n**Week**\n\n")])
        #expect(whole?.parts == [Self.words("Here it is.\n\n"), Self.view("<p>12</p>")])
        #expect(whole?.streaming == false)
    }

    /// A widget that never closed is not drawn once the reply is over: its words say what there was.
    @Test func aWidgetStillBeingWrittenGoesWhenTheReplyEnds() {
        let writing = [Self.laid("b", [Self.words("Here.\n\n"), Self.view("<p>1</p>", done: false)]), Self.piece("b", "Here.\n\n")]
        #expect(reply(writing + [Self.said("b", "Here.\n\n**Week**")])?.parts == [Self.words("Here.\n\n")])
        #expect(reply(writing + [done(1)])?.parts == [Self.words("Here.\n\n")])
    }

    @Test func isNotCarriedToAnotherReplyUnderTheSameId() {
        let events = [Self.laid("b", [Self.view("<p>1</p>")]), Self.said("b", "**Week**\n\n"), Self.said("b", "Something else.")]
        #expect(reply(events)?.parts == nil)
    }

    private func drawn(_ text: String, _ parts: [ReplyPart]?, streaming: Bool = false) -> [ReplyPart]? {
        replySegments(AssistantItem(id: "b", text: text, streaming: streaming, parts: parts))
    }

    @Test func isDrawnInItsPlaceWithTheWordsAroundIt() {
        let parts = [Self.words("Voilà.\n\n"), Self.view("<p>1</p>")]
        #expect(drawn("Voilà.\n\n**Week**\n\n", parts) == parts)
        // Words written after the last layout follow it.
        #expect(drawn("Voilà.\n\n**Week**\n\nAnd more.", parts) == parts + [Self.words("And more.")])
        #expect(drawn("Voilà.\n\nSo.", [Self.view("<p>1</p>", words: ""), Self.words("Voilà.\n\n")]) == [Self.view("<p>1</p>", words: ""), Self.words("Voilà.\n\nSo.")])
        // The layout is ahead of the words.
        #expect(drawn("Voi", parts, streaming: true) == parts)
        #expect(drawn("", [Self.view("<p>1</p>", done: false)], streaming: true) == [Self.view("<p>1</p>", done: false)])
    }

    @Test func isPlainWordsWhenThereIsNothingToDrawOrTheTwoDoNotAgree() {
        #expect(drawn("Yes.", nil) == nil)
        #expect(drawn("Yes.", [Self.words("Yes.")]) == nil)
        #expect(drawn("Other words.", [Self.words("Here.\n\n"), Self.view("<p>1</p>")]) == nil)
        #expect(drawn("Here.\n\n", [Self.words("Here.\n\n"), Self.view("<p>1</p>", done: false)]) == nil)
    }
}

@Suite("The time on a message")
struct MessageTimeTests {
    private func times(_ s: SyncState) -> [Int?] {
        items(s).compactMap { if case let .user(u) = $0 { .some(u.at) } else { nil } }
    }

    private let sent = SyncAction.sending(slot: "a", clientId: "c1", text: "ship it", at: 1000, thumbs: [], opening: false)

    @Test func theMacsCopyWithNoTimeKeepsThePhones() {
        #expect(times(run([sent, event("a", 1, user("ship it", at: nil, by: "phone:p1:c1"))])) == [1000])
    }

    @Test func theMacsTimeIsTheOneKeptWhenItHasOne() {
        #expect(times(run([sent, event("a", 1, user("ship it", at: 2000, by: "phone:p1:c1"))])) == [2000])
    }

    @Test func aChatStartedOverWithNoTimesKeepsTheOnesKnown() {
        let told = run(live([user("ship it", at: 1000, by: "desktop"), user("and check", at: 2000, by: "phone:p1:c1")]))
        let again = run([reset("a", 9, [user("ship it", at: nil), user("and check", at: nil, by: "phone:p1:c1")])], from: told)
        #expect(times(again) == [1000, 2000])
    }

    @Test func aTimeIsNotGuessedForWordsSaidTwice() {
        let told = run(live([user("go", at: 1000, by: "desktop")]))
        let again = run([reset("a", 9, [user("go", at: nil, by: "phone:p1:c1"), user("go", at: nil, by: "phone:p1:c2")])], from: told)
        #expect(times(again) == [nil, nil])
    }

    @Test func aChatStartedOverInPagesKeepsTheTimesOfLaterPages() {
        let told = run(live([user("ship it", at: 1000, by: "desktop"), user("and check", at: 2000, by: "phone:p1:c1")]))
        let again = run([reset("a", 9, [user("ship it", at: nil)], done: false),
                         reset("a", 9, [user("and check", at: nil, by: "phone:p1:c1")], page: 1)], from: told)
        #expect(times(again) == [1000, 2000])
    }

    @Test func anEarlierPageWithNoTimesKeepsTheOnesKnown() {
        let told = run(live([user("ship it", at: 1000, by: "phone:p1:c1")]))
        let more = run([.earlier(slot: "a", events: [user("before", at: 1), user("ship it", at: nil, by: "phone:p1:c1")], hidden: 0)], from: told)
        #expect(times(more) == [1, 1000])
    }
}

@Suite("The time on a reply")
struct ReplyTimeTests {
    private func times(_ s: SyncState) -> [Int?] {
        items(s).compactMap { if case let .assistant(a) = $0 { .some(a.at) } else { nil } }
    }

    private func said(_ at: Int?) -> RemoteEvent { .assistantText(.init(at: at, blockId: "b", text: "Done.")) }

    @Test func isTheOneTheMacToldAndNoneWhileItIsWritten() {
        let writing = run(live([.textDelta(.init(blockId: "b", text: "Do"))]))
        #expect(times(writing) == [nil])
        #expect(times(run([event("a", 2, said(500))], from: writing)) == [500])
    }

    @Test func isKeptWhenItIsToldAgainWithNone() {
        #expect(times(run(live([said(500), said(nil)]))) == [500])
    }

    @Test func isKeptAsItsLayoutAndCardCome() {
        let s = run(live([said(500), .highlights(.init(blockId: "b", card: .init(headline: "Done.", lines: [], more: 0)))]))
        #expect(times(s) == [500])
    }

    @Test func isKeptThroughAChatStartedOverWithNone() {
        let again = run([reset("a", 9, [said(nil)])], from: run(live([said(500)])))
        #expect(times(again) == [500])
    }

    @Test func isToldOfATurnsEndTooAndKeptWhenTheEndComesAgainWithNone() {
        let ends: (SyncState) -> [Int?] = { s in items(s).compactMap { if case let .turn(t) = $0 { .some(t.at) } else { nil } } }
        let end: (Int?) -> RemoteEvent = { .turnDone(.init(at: $0, durationMs: 1, isError: false, result: "done")) }
        #expect(ends(run(live([said(500), end(900)]))) == [900])
        #expect(ends(run(live([said(500), end(900), end(nil)]))) == [900])
    }

    @Test func isNotAskedOfAChatKeptByTheAppBefore() throws {
        let turn = try JSONDecoder().decode(TurnItem.self, from: Data(#"{"id":"t","isError":false,"stopped":false}"#.utf8))
        #expect(turn.at == nil)
        let kept = #"{"id":"b","text":"Done.","streaming":false}"#
        let item = try JSONDecoder().decode(AssistantItem.self, from: Data(kept.utf8))
        #expect(item.at == nil && item.text == "Done.")
    }
}
