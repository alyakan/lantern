import LanternProtocol
import LanternSync
import LanternView
import Testing

private func prompt(_ tool: String, _ input: JSONValue?, state: PromptState = .open) -> PromptItem {
    PromptItem(id: "r1", toolName: tool, input: input, state: state, by: nil)
}

private func waiting(_ id: String, at: Int, slot: String = "a") -> Waiting {
    Waiting(at: at, input: .object(["command": .string("ls")]), requestId: id, slot: slot, toolName: "Bash")
}

@Suite("Swiping to allow")
struct SwipeTests {
    @Test func aPressAShortDragAndADragBackNeverAllow() {
        #expect(!swipeAllows(0, track: 300))
        #expect(!swipeAllows(100, track: 300))
        #expect(!swipeAllows(-400, track: 300))
    }

    /// Half a swipe is enough (Aly: "it used to be like half a swipe, not full width").
    @Test func halfwayAlongAllows() {
        #expect(swipeAllows(150, track: 300))
        #expect(swipeAllows(900, track: 300))
        #expect(!swipeAllows(149, track: 300))
    }

    @Test func progressStaysOnTheTrack() {
        #expect(swipeProgress(150, track: 300) == 0.5)
        #expect(swipeProgress(-10, track: 300) == 0)
        #expect(swipeProgress(400, track: 300) == 1)
        #expect(swipeProgress(10, track: 0) == 0)
        #expect(swipeProgress(.nan, track: 300) == 0)
        #expect(swipeProgress(.infinity, track: 300) == 0)
    }
}

@Suite("Which prompts dock in place of the message box")
struct DockTests {
    @Test func aQuestionAndACommandDock() {
        #expect(docksInPlaceOfBox(prompt("AskUserQuestion", .object(["questions": .array([])]))))
        #expect(docksInPlaceOfBox(prompt("Bash", .object(["command": .string("npm test")]))))
    }

    @Test func aShortEditDocksAndALongWriteStaysInTheChat() {
        #expect(docksInPlaceOfBox(prompt("Edit", .object(["file_path": .string("/x"), "old_string": .string("a"), "new_string": .string("b")]))))
        let long = (0 ..< 20).map { "line \($0)" }.joined(separator: "\n")
        #expect(!docksInPlaceOfBox(prompt("Write", .object(["file_path": .string("/x"), "content": .string(long)]))))
    }

    @Test func aPlanAndAnApprovalByNameLeaveTheBoxItsPlace() {
        #expect(!docksInPlaceOfBox(prompt("ExitPlanMode", .object(["plan": .string("Do it")]))))
        #expect(!docksInPlaceOfBox(prompt(approvalTool, .object(["title": .string("Merge it?"), "body": .string("PR")]))))
    }

    @Test func anApprovalIsPinnedWhateverComesAfterIt() {
        var view = ChatView()
        let ask = prompt(approvalTool, .object(["action": .string("Push")]))
        view.items = [.prompt(ask), .user(UserItem(id: "u", text: "and tell me when it is done", at: 2, sentBy: nil))]
        #expect(pinnedApproval(view, waiting: [], slot: "a") == ask)
    }

    @Test func anApprovalTheChatLostIsPinnedFromTheMacsList() {
        let input = JSONValue.object(["action": .string("Push")])
        let listed = [Waiting(at: 1, input: input, requestId: "r1", slot: "a", toolName: approvalTool),
                      Waiting(at: 2, input: input, requestId: "r2", slot: "b", toolName: approvalTool),
                      Waiting(at: 3, input: .object(["command": .string("ls")]), requestId: "r3", slot: "a", toolName: "Bash")]
        #expect(pinnedApproval(ChatView(), waiting: listed, slot: "a")?.id == "r1")
        #expect(pinnedApproval(nil, waiting: listed, slot: "a")?.id == "r1")
        #expect(pinnedApproval(ChatView(), waiting: listed, slot: "c") == nil)
    }

    @Test func anAnsweredApprovalIsNotPinnedAgainWhileTheListCatchesUp() {
        let input = JSONValue.object(["action": .string("Push")])
        let listed = [Waiting(at: 1, input: input, requestId: "r1", slot: "a", toolName: approvalTool)]
        for allowed in [true, false] {
            var view = ChatView()
            view.items = [.prompt(PromptItem(id: "r1", toolName: approvalTool, input: input, state: allowed ? .allowed : .denied, by: nil))]
            #expect(pinnedApproval(view, waiting: listed, slot: "a") == nil)
        }
    }

    /// What happened on a phone on 2026-12-25: an approval was asked beside another step, a message was sent from the phone while it
    /// waited, and the chat was followed again and loaded again. It must be there after every one of these.
    @Test func anApprovalIsThereAfterEverythingThatCanHappenWhileItWaits() {
        let input = JSONValue.object(["action": .string("Install it")])
        let asked = RemoteEvent.permissionRequested(.init(input: input, requestId: "r1", toolName: approvalTool))
        let listed = [Waiting(at: 5, input: input, requestId: "r1", slot: "a", toolName: approvalTool)]
        let mine = RemoteEvent.userText(.init(at: 9, sentBy: "phone:c1", text: "install it"))
        let steps: [RemoteEvent] = [
            .userText(.init(at: 1, sentBy: "desktop", text: "carry on")),
            .toolStarted(.init(name: "Bash", summary: "gh run list", toolUseId: "t1")),
            .toolStarted(.init(name: "mcp__lantern__request_approval", summary: "Install it", toolUseId: "t2")),
        ]
        func event(_ seq: Int, _ e: RemoteEvent) -> SyncAction { .pushed(.event(.init(event: e, seq: seq, slot: "a"))) }
        func reset(_ seq: Int, _ events: [RemoteEvent], page: Int = 0, done: Bool = true) -> SyncAction {
            .pushed(.reset(.init(done: done, events: events, hidden: 0, page: page, seq: seq, slot: "a")))
        }
        var s = [reset(3, steps), event(4, asked)].reduce(SyncState()) { reduce($0, $1) }
        let after: [(String, SyncAction)] = [
            ("the step beside it ended", event(5, .toolFinished(.init(isError: false, toolUseId: "t1")))),
            ("the Mac listed it", .waiting(listed, observed: ["a": ["r1"]])),
            ("a message is on its way", .sending(slot: "a", clientId: "c1", text: "install it", at: 9, thumbs: [], opening: false)),
            ("the Mac took the message", event(6, mine)),
            ("the send was answered", .sent(slot: "a", clientId: "c1", since: 9)),
            ("the chat was loaded again without it, first page", reset(6, steps, done: false)),
            ("and its last page", reset(6, [mine], page: 1)),
            ("a claude started, which withdraws what was open", event(7, .sessionStarted(.init(sessionId: "s")))),
            ("the Mac listed it once more", .waiting(listed, observed: ["a": ["r1"]])),
            ("the chat was let go of", .forget(slot: "a")),
        ]
        for (what, action) in after {
            s = reduce(s, action)
            // A withdrawal takes it off this phone's list too, until the Mac lists it again.
            if what.hasPrefix("a claude started") { continue }
            #expect(pinnedApproval(s.views["a"], waiting: s.waiting, slot: "a")?.id == "r1", Comment(rawValue: what))
        }
    }

    @Test func aPromptWithdrawnHereButStillOnTheMacsListIsPinned() {
        let input = JSONValue.object(["action": .string("Push")])
        var view = ChatView()
        view.items = [.prompt(PromptItem(id: "r1", toolName: approvalTool, input: input, state: .withdrawn, by: nil))]
        let listed = [Waiting(at: 1, input: input, requestId: "r1", slot: "a", toolName: approvalTool)]
        #expect(pinnedApproval(view, waiting: listed, slot: "a")?.state == .open)
    }

    @Test func anAnsweredPromptDoesntDock() {
        #expect(!docksInPlaceOfBox(prompt("Bash", .object(["command": .string("ls")]), state: .allowed)))
    }
}

@Suite("What a decision came to")
struct OutcomeTests {
    @Test func goneWhileUntouchedWasAnsweredElsewhere() {
        #expect(outcomeWhenGone(.none) == .elsewhere(ours: false))
    }

    @Test func goneWhileOursWasGoingIsOurs() {
        #expect(outcomeWhenGone(.sending) == .elsewhere(ours: true))
        #expect(outcomeWhenGone(.failed("lost")) == .elsewhere(ours: true))
    }

    @Test func anOutcomeAlreadyReachedStays() {
        #expect(outcomeWhenGone(.done(allowed: true, swiped: true)) == .done(allowed: true, swiped: true))
        #expect(outcomeWhenGone(.elsewhere(ours: false)) == .elsewhere(ours: false))
    }

    @Test func aLateReplyDoesntUndoElsewhere() {
        #expect(outcomeWhenAnswered(.elsewhere(ours: true), allowed: true, swiped: true) == .elsewhere(ours: true))
        #expect(outcomeWhenAnswered(.sending, allowed: false, swiped: false) == .done(allowed: false, swiped: false))
        #expect(outcomeWhenFailed(.elsewhere(ours: true), "x") == .elsewhere(ours: true))
        #expect(outcomeWhenFailed(.sending, "x") == .failed("x"))
    }

    @Test func itClosesSoonerForWhatWasJustPressed() {
        #expect(closeAfter(.done(allowed: true, swiped: true)) == .milliseconds(1000))
        #expect(closeAfter(.done(allowed: false, swiped: false)) == .milliseconds(800))
        #expect(closeAfter(.elsewhere(ours: false)) == .milliseconds(1500))
        #expect(closeAfter(.none) == nil)
        #expect(closeAfter(.sending) == nil)
        #expect(closeAfter(.failed("x")) == nil)
    }

    @Test func anApprovalsCardStaysForItsTick() {
        #expect(answerHold(reduceMotion: false) == .milliseconds(850))
        #expect(answerHold(reduceMotion: true) == .milliseconds(500))
        // Long enough for the swipe's 250 ms close and the check's change, and shorter than the sheet's own 1 s.
        #expect(answerHold(reduceMotion: true) > .milliseconds(250))
        #expect(answerHold(reduceMotion: false) < .milliseconds(1000))
    }

    @Test func stillOpenUntilItIsDecided() {
        #expect(DecideOutcome.none.isOpen)
        #expect(DecideOutcome.sending.isOpen)
        #expect(DecideOutcome.failed("x").isOpen)
        #expect(!DecideOutcome.done(allowed: true, swiped: true).isOpen)
        #expect(!DecideOutcome.elsewhere(ours: true).isOpen)
    }
}

@Suite("What the sheet shows while nothing waits")
struct UnansweredStanceTests {
    @Test func theMacsListLoadedMeansItWasAnswered() {
        #expect(unansweredStance(loaded: true, gaveUp: false) == .answered)
        #expect(unansweredStance(loaded: true, gaveUp: true) == .answered)
    }

    @Test func beforeTheWaitEndsItListens() {
        #expect(unansweredStance(loaded: false, gaveUp: false) == .listening)
    }

    @Test func afterTheWaitEndsWithNoWordItOffersToTryAgain() {
        #expect(unansweredStance(loaded: false, gaveUp: true) == .silent)
    }
}

@Suite("Going through what waits, one after another")
struct ReviewQueueTests {
    @Test func theOldestOtherComesNext() {
        let list = [waiting("c", at: 30), waiting("a", at: 10), waiting("b", at: 20)]
        #expect(nextWaiting(list, after: "a")?.requestId == "b")
        #expect(nextWaiting(list, after: "b")?.requestId == "a")
        #expect(nextWaiting([waiting("a", at: 1)], after: "a") == nil)
        #expect(nextWaiting([], after: "a") == nil)
    }

    @Test func theFirstToReviewIsTheOldest() {
        #expect(firstWaiting([waiting("c", at: 30), waiting("a", at: 10)])?.requestId == "a")
        #expect(firstWaiting([]) == nil)
    }

    @Test func saysHowManyMoreWait() {
        #expect(moreWaitingWords(0) == nil)
        #expect(moreWaitingWords(1) == "1 more waiting after this")
        #expect(moreWaitingWords(3) == "3 more waiting after this")
    }
}

@Suite("A question's answers")
struct AnswersTests {
    let qs = [Question(question: "Which?", header: "", options: [], multiSelect: false), Question(question: "Also?", header: "", options: [], multiSelect: true)]

    @Test func everyQuestionNeedsAnAnswer() {
        #expect(answersFrom(qs, picks: ["Which?": ["A"]], typed: [:]) == nil)
    }

    @Test func picksJoinAndTypedWordsWin() throws {
        let a = try #require(answersFrom(qs, picks: ["Which?": ["A"], "Also?": ["X", "Y"]], typed: ["Which?": "  My own  "]))
        #expect(a.map(\.0) == ["Which?", "Also?"])
        #expect(a.map(\.1) == ["My own", "X, Y"])
    }

    @Test func blankTypedWordsFallBackToThePicks() {
        #expect(answersFrom([qs[0]], picks: ["Which?": ["A"]], typed: ["Which?": "   "])?.first?.1 == "A")
    }
}
