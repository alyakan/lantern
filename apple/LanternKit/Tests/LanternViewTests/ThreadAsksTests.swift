import LanternProtocol
import LanternSync
import LanternView
import Testing

private func chat(_ slot: String, title: String? = "A thread", status: ChatStatus = .idle, lead: String? = nil, ready: Bool? = nil, failed: Bool? = nil, resolved: Bool? = nil, preview: String? = nil) -> RemoteChat {
    RemoteChat(activeAt: 1000, failed: failed, lastSeq: 1, lead: lead, preview: preview, project: "lantern", readyToMerge: ready, resolved: resolved, slot: slot, status: status, title: title)
}

private func question(_ slot: String, _ text: String, at: Int = 1) -> Waiting {
    Waiting(at: at, input: .object(["questions": .array([.object(["question": .string(text), "options": .array([])])])]), requestId: "q-\(slot)", slot: slot, toolName: "AskUserQuestion")
}

@Suite("The cards over the box for what needs you")
struct ThreadAsksTests {
    let now = 100 * 60000

    @Test func nothingNeedsYouSoThereIsNoCardEvenWithThreadsAtWork() {
        let list = [chat("main"), chat("w1", status: .working, lead: "main"), chat("w2", status: .idle, lead: "main"), chat("w3", status: .ended, lead: "main")]
        #expect(threadAsksOf(list, lead: "main", now: now).isEmpty)
    }

    @Test func aQuestionSaysWhoAsksAndAnswerOpensIt() {
        let list = [chat("main"), chat("w1", title: "Ship card", status: .needsYou, lead: "main")]
        let asks = threadAsksOf(list, lead: "main", now: now, waiting: [question("w1", "Keep the old lock for hand runs?")])
        #expect(asks.count == 1)
        #expect((asks[0].kicker, asks[0].kind, asks[0].action) == ("Ship card asks", .question, .answer))
        #expect(asks[0].action.label == "Answer")
        #expect(asks[0].text == "Keep the old lock for hand runs?")
    }

    @Test func aToolItWantsToUseSaysLook() {
        let run = Waiting(at: 1, input: .object(["command": .string("npm test"), "description": .string("Run the tests")]), requestId: "b", slot: "w1", toolName: "Bash")
        let asks = threadAsksOf([chat("main"), chat("w1", status: .needsYou, lead: "main")], lead: "main", now: now, waiting: [run])
        #expect((asks[0].kind, asks[0].action.label, asks[0].text) == (.approval, "Look", "Run the tests"))
    }

    @Test func aBranchReadyToMergeIsACardWithMerge() {
        let list = [chat("main"), chat("w1", title: "Login form", lead: "main", ready: true, preview: "Fixes checked, security check passed.")]
        let asks = threadAsksOf(list, lead: "main", now: now)
        #expect((asks[0].kicker, asks[0].action.label, asks[0].text) == ("Login form · Ready to merge", "Merge…", "Fixes checked, security check passed."))
    }

    @Test func aThreadThatStoppedOnAnErrorIsACardButOneStoppedOnPurposeOrResolvedIsNot() {
        let list = [chat("main"), chat("w1", status: .ended, lead: "main", failed: true), chat("w2", status: .ended, lead: "main"), chat("w3", status: .ended, lead: "main", failed: true, resolved: true)]
        let asks = threadAsksOf(list, lead: "main", now: now)
        #expect(asks.map(\.slot) == ["w1"])
        #expect((asks[0].kind, asks[0].kicker) == (.failed, "A thread · Stopped"))
    }

    @Test func severalAreOrderedQuestionsOldestFirstThenMergesThenFailures() {
        let list = [chat("main"), chat("w1", status: .ended, lead: "main", failed: true), chat("w2", lead: "main", ready: true), chat("w3", status: .needsYou, lead: "main"), chat("w4", status: .needsYou, lead: "main")]
        let waiting = [question("w3", "Later", at: 9), question("w4", "Earlier", at: 3)]
        let asks = threadAsksOf(list, lead: "main", now: now, waiting: waiting)
        #expect(asks.map(\.slot) == ["w4", "w3", "w2", "w1"])
        #expect(asks.map(\.kind) == [.question, .question, .merge, .failed])
    }

    @Test func aChatWithoutThreadsHasNoCards() {
        #expect(threadAsksOf([chat("main"), chat("w1", status: .needsYou, lead: "main")], lead: "w1", now: now).isEmpty)
        #expect(threadAsksOf([chat("main")], lead: "main", now: now).isEmpty)
    }

    @Test func theButtonTurnsAmberForAnyAskAndItsRingTurnsWhileAThreadWorks() {
        func button(_ list: [RemoteChat]) -> ThreadsButtonState? { threadsButtonOf(threads: threadsOf(list, lead: "main", now: now), others: []) }
        #expect(button([chat("main"), chat("w1", lead: "main", ready: true)])?.tint == .needsYou)
        #expect(button([chat("main"), chat("w1", status: .ended, lead: "main", failed: true)])?.tint == .needsYou)
        let working = button([chat("main"), chat("w1", status: .working, lead: "main"), chat("w2", lead: "main")])
        #expect((working?.tint, working?.working) == (.working, true))
        #expect(button([chat("main"), chat("w1", lead: "main")])?.working == false)
    }
    @Test func aThreadMarkedResolvedStillAsksForItsMerge() {
        let list = [chat("main"), chat("w1", title: "Login form", lead: "main", ready: true, resolved: true), chat("w2", lead: "main")]
        let asks = threadAsksOf(list, lead: "main", now: now)
        #expect(asks.map(\.slot) == ["w1"])
        #expect((asks[0].kind, asks[0].action) == (.merge, .merge))
        let threads = threadsOf(list, lead: "main", now: now)
        #expect(threads?.ready == 1)
        #expect(threads?.line == "1 thread · ready to merge")
        #expect(threadsButtonOf(threads: threads, others: [])?.tint == .needsYou)
    }

    @Test func aFailedThreadWithAMergeToAnswerHasTheMergeCardAlone() {
        let list = [chat("main"), chat("w1", status: .ended, lead: "main", ready: true, failed: true)]
        #expect(threadAsksOf(list, lead: "main", now: now).map(\.kind) == [.merge])
    }

    @Test func theSpokenLineNamesWhatTheButtonTintsFor() {
        let list = [chat("main"), chat("w1", status: .ended, lead: "main", failed: true), chat("w2", status: .working, lead: "main"), chat("w3", lead: "main")]
        #expect(threadsOf(list, lead: "main", now: now)?.line == "3 threads · 1 stopped on an error · 1 working")
        #expect(threadsOf([chat("main"), chat("w1", status: .ended, lead: "main", failed: true)], lead: "main", now: now)?.line == "1 thread · 1 stopped on an error")
    }

    @Test func theStackStaysOnTheCardTheUserIsOn() {
        // An earlier card goes: the same card, one place up.
        #expect(stackIndex(ids: ["b", "c"], current: "b", was: 1) == 0)
        // A new one arrives before it: the same card, one place down.
        #expect(stackIndex(ids: ["a", "b", "c"], current: "b", was: 0) == 1)
        // Nothing chosen yet: the first.
        #expect(stackIndex(ids: ["a", "b"], current: nil, was: 0) == 0)
        // The card on show goes: its neighbour at that place, or the last one.
        #expect(stackIndex(ids: ["a", "c"], current: "b", was: 1) == 1)
        #expect(stackIndex(ids: ["a"], current: "b", was: 1) == 0)
        #expect(stackIndex(ids: [], current: "b", was: 3) == 0)
        // The view follows what is on show after every change (not only after a swipe), so removals one after another keep it.
        var (current, was) = (Optional("b"), 1)
        for ids in [["a", "c", "d"], ["c", "d"]] {
            let at = stackIndex(ids: ids, current: current, was: was)
            (current, was) = (ids[at], at)
        }
        #expect(current == "c")
    }

    @Test func theStackForgetsTheCardsThatWentAway() {
        var heights: [String: Double] = ["a": 70, "b": 92, "c": 70]
        // b is answered: only a and c are remembered.
        heights = keepingCards(heights, ids: ["a", "c"])
        #expect(heights == ["a": 70, "c": 70])
        // A new card d arrives and is measured, then every card goes: nothing is left.
        heights["d"] = 80
        heights = keepingCards(heights, ids: ["a", "c", "d"])
        #expect(heights.count == 3)
        heights = keepingCards(heights, ids: [])
        #expect(heights.isEmpty)
    }
}
