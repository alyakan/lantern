import LanternProtocol
import LanternSync
import LanternView
import Testing

private func chat(_ slot: String, _ status: ChatStatus = .idle, title: String? = "A thread", lead: String? = nil, ready: Bool? = nil, failed: Bool? = nil, resolved: Bool? = nil, paused: Bool? = nil) -> RemoteChat {
    RemoteChat(activeAt: 1000, autoPaused: paused, failed: failed, lastSeq: 1, lead: lead, project: "lantern", readyToMerge: ready, resolved: resolved, slot: slot, status: status, title: title)
}

private func step(_ name: String, _ summary: String = "", done: Bool = false) -> Item {
    var s = StepItem(id: "\(name)-\(summary)", name: name, summary: summary)
    s.done = done
    return .step(s)
}

private func view(_ items: [Item], thinking: Bool = false) -> ChatView {
    var v = ChatView()
    v.items = items
    v.thinking = thinking
    return v
}

@Suite("How the mark in a chat's bar stands")
struct ChatMarkTests {
    private func mark(_ chats: [RemoteChat], view: ChatView? = nil, waiting: [Waiting] = [], connected: Bool = true) -> ChatMark {
        chatMarkOf(chats, slot: "main", view: view, waiting: waiting, connected: connected, now: 1000)
    }

    @Test func itMovesWhileTheChatWorks() {
        #expect(mark([chat("main", .working)]) == ChatMark(working: true, needsYou: false))
    }

    @Test func itMovesWhileAnyThreadOfTheChatWorksThoughTheChatItselfRests() {
        #expect(mark([chat("main"), chat("w1", lead: "main"), chat("w2", .working, lead: "main")]).working)
    }

    @Test func anotherChatWorkingDoesNotMoveIt() {
        #expect(mark([chat("main"), chat("other", .working), chat("w1", .working, lead: "other")]) == ChatMark(working: false, needsYou: false))
    }

    @Test func workAndNeedingYouAreTwoFactsThatCanBothHold() {
        #expect(mark([chat("main"), chat("w1", .needsYou, lead: "main"), chat("w2", .working, lead: "main")]) == ChatMark(working: true, needsYou: true))
    }

    @Test func aMergeAThreadThatFailedAndAPauseAllNeedYou() {
        #expect(mark([chat("main"), chat("w1", lead: "main", ready: true)]).needsYou)
        #expect(mark([chat("main"), chat("w1", .ended, lead: "main", failed: true)]).needsYou)
        #expect(mark([chat("main", paused: true)]).needsYou)
        #expect(mark([chat("main", .needsYou)]).needsYou)
    }

    @Test func aQuestionOpenInTheChatNeedsYouBeforeTheChatListSaysSo() {
        let ask = PromptItem(id: "p", toolName: "AskUserQuestion", input: nil, state: .open, by: nil)
        #expect(mark([chat("main", .working)], view: view([.prompt(ask)])).needsYou)
    }

    @Test func withoutTheMacNothingIsKnownToMoveSoItRests() {
        #expect(!mark([chat("main", .working), chat("w1", .working, lead: "main")], connected: false).working)
    }

    @Test func voiceOverHearsTheNameAndTheState() {
        #expect(ChatMark(working: false, needsYou: false).spoken(title: "Meal plan sync") == "Meal plan sync, resting")
        #expect(ChatMark(working: true, needsYou: false).spoken(title: "Meal plan sync") == "Meal plan sync, working")
        #expect(ChatMark(working: true, needsYou: true).spoken(title: "Meal plan sync") == "Meal plan sync, working, needs you")
        #expect(ChatMark(working: false, needsYou: true).spoken(title: "Meal plan sync") == "Meal plan sync, needs you")
    }
}

@Suite("What the pill under the mark says")
struct MarkPillTests {
    private func words(_ chats: [RemoteChat], _ v: ChatView? = nil, connected: Bool = true) -> String? {
        pillWords(chats, slot: "main", view: v, connected: connected, now: 1000)
    }

    @Test func nothingWhileNothingGoesOn() {
        #expect(words([chat("main"), chat("w1", lead: "main")], view([step("Bash", "npm test", done: true)])) == nil)
        #expect(words([chat("main", .needsYou)]) == nil)
        #expect(words([chat("main", .working)], connected: false) == nil)
    }

    @Test func theStepUnderWayInWords() {
        let main = [chat("main", .working)]
        #expect(words(main, view([step("Read", "a.swift", done: true), step("Edit", "b.swift")])) == "Editing code")
        #expect(words(main, view([step("Read", "/Users/aly/secret/a.swift")])) == "Reading files")
        #expect(words(main, view([step("mcp__x__y", "{…}")])) == "Using a tool")
        #expect(words(main, view([step("Bash", "cargo build")])) == "Running a command")
    }

    @Test func aTestRunSaysTests() {
        let main = [chat("main", .working)]
        for command in ["npm test -- mobile", "swift test", "cargo test --lib remote::", "npx vitest run", "cd app; pytest -q", "xcodebuild -scheme App test", "Run the phone's tests"] {
            #expect(words(main, view([step("Bash", command)])) == "Running tests", "\(command)")
        }
        for command in ["git commit -m \"add tests\"", "grep -rn test src", "ls tests", "cat test.txt"] {
            #expect(words(main, view([step("Bash", command)])) == "Running a command", "\(command)")
        }
    }

    @Test func betweenStepsItWritesOrThinksOrJustWorks() {
        let main = [chat("main", .working)]
        #expect(words(main, view([.assistant(AssistantItem(id: "a", text: "So", streaming: true))])) == "Writing")
        #expect(words(main, view([], thinking: true)) == "Thinking")
        #expect(words(main, view([step("Read", "a", done: true)])) == "Working")
        #expect(words(main) == "Working")
    }

    @Test func threadsAreCountedWhenTheChatItselfRests() {
        #expect(words([chat("main"), chat("w1", .working, lead: "main")]) == "1 thread working")
        #expect(words([chat("main"), chat("w1", .working, lead: "main"), chat("w2", .working, lead: "main")]) == "2 threads working")
        #expect(words([chat("main", .working), chat("w1", .working, lead: "main")]) == "Working")
    }
}

@Suite("The pill's pace: it never flickers between short steps")
struct PillPaceTests {
    @Test func itShowsOnlyOnceSomethingHasGoneOnForAMoment() {
        var p = PillPace()
        p.want("Reading files", now: 0)
        #expect(p.shown(now: 0) == nil)
        #expect(p.next(now: 0) == PillPace.settle)
        #expect(p.shown(now: PillPace.settle) == "Reading files")
        #expect(p.next(now: PillPace.settle) == nil)
    }

    @Test func aStepOverInAMomentIsNeverShown() {
        var p = PillPace()
        p.want("Reading files", now: 0)
        p.want(nil, now: 300)
        #expect(p.shown(now: 5000) == nil)
    }

    @Test func wordsStayLongEnoughToBeRead() {
        var p = PillPace()
        p.want("Reading files", now: 0)
        _ = p.shown(now: PillPace.settle)
        p.want("Running tests", now: PillPace.settle + 10)
        #expect(p.shown(now: PillPace.settle + 10 + PillPace.settle) == "Reading files")
        #expect(p.shown(now: PillPace.settle + PillPace.dwell) == "Running tests")
    }

    @Test func aGapBetweenTwoStepsDoesNotBlink() {
        var p = PillPace()
        p.want("Running tests", now: 0)
        _ = p.shown(now: 1000)
        p.want(nil, now: 9000)
        #expect(p.shown(now: 9100) == "Running tests")
        p.want("Running tests", now: 9200)
        #expect(p.shown(now: 20000) == "Running tests")
    }

    @Test func itGoesOnceTheWorkIsOver() {
        var p = PillPace()
        p.want("Running tests", now: 0)
        _ = p.shown(now: 1000)
        p.want(nil, now: 9000)
        #expect(p.next(now: 9000) == PillPace.linger)
        #expect(p.shown(now: 9000 + PillPace.linger) == nil)
        #expect(p.next(now: 9000 + PillPace.linger) == nil)
    }

    @Test func stepsTooShortToNameAreCalledWorkingNotLeftUnderAnOldName() {
        var p = PillPace()
        p.want("Running tests", now: 0)
        _ = p.shown(now: 1000)
        var at = 10000
        for i in 0 ..< 30 {
            p.want(i.isMultiple(of: 2) ? "Reading files" : "Editing code", now: at)
            _ = p.shown(now: at)
            at += 200
        }
        #expect(p.shown(now: at) == "Working")
    }

    @Test func askingAgainForTheSameWordsDoesNotStartTheWaitOver() {
        var p = PillPace()
        for t in stride(from: 0, through: PillPace.settle, by: 100) { p.want("Reading files", now: t) }
        #expect(p.shown(now: PillPace.settle) == "Reading files")
    }
}
