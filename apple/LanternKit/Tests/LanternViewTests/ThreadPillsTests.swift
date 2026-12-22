import LanternProtocol
import LanternSync
import LanternView
import Testing

private func chat(_ slot: String, title: String? = "A thread", status: ChatStatus = .idle, lead: String? = nil, ready: Bool? = nil, progress: RemoteThreadProgress? = nil) -> RemoteChat {
    RemoteChat(activeAt: 1000, lastSeq: 1, lead: lead, progress: progress, project: "lantern", readyToMerge: ready, slot: slot, status: status, title: title)
}

@Suite("The pills over a coordinator's box")
struct ThreadPillsTests {
    let now = 100 * 60000

    @Test func aWorkingThreadSaysItsStepAndHowFarItsChecklistHasGot() {
        let list = [chat("main"), chat("w1", title: "Login", status: .working, lead: "main", progress: RemoteThreadProgress(done: 2, step: "Build the card", total: 5))]
        let pill = threadPillsOf(list, lead: "main", now: now)[0]
        #expect((pill.title, pill.dot, pill.text) == ("Login", .working, "3 of 5 · Build the card"))
        #expect(pill.fraction == 0.4)
    }

    @Test func aThreadWithNoChecklistSaysItsStatusAndHasNoBar() {
        let list = [chat("main"), chat("w1", status: .working, lead: "main"), chat("w2", status: .idle, lead: "main")]
        let pills = threadPillsOf(list, lead: "main", now: now)
        #expect(pills.map(\.text) == ["Working", "Done"])
        #expect(pills.map(\.fraction) == [nil, nil])
        #expect(pills.map(\.dot) == [.working, .done])
    }

    @Test func aThreadParkedOnAJobSaysWhatItWaitsOn() {
        let progress = RemoteThreadProgress(done: 1, parked: true, total: 3, waitingOn: "cargo build")
        let list = [chat("main"), chat("w1", status: .idle, lead: "main", progress: progress)]
        let pill = threadPillsOf(list, lead: "main", now: now)[0]
        #expect((pill.dot, pill.text) == (.parked, "2 of 3 · waiting on cargo build"))
    }

    @Test func aThreadThatNeedsYouOrIsReadyToMergeSaysSoAndComesFirst() {
        let waiting = [Waiting(at: 1, input: .object(["command": .string("npm test"), "description": .string("Run the tests")]), requestId: "b", slot: "w2", toolName: "Bash")]
        let list = [chat("main"), chat("w1", status: .working, lead: "main"), chat("w2", status: .needsYou, lead: "main"), chat("w3", status: .idle, lead: "main", ready: true)]
        let pills = threadPillsOf(list, lead: "main", now: now, waiting: waiting)
        #expect(pills.map(\.slot) == ["w2", "w3", "w1"])
        #expect(pills.map(\.text) == ["Needs you · Run the tests", "Ready to merge", "Working"])
        #expect(pills.map(\.dot) == [.needsYou, .done, .working])
    }

    @Test func aChatWithoutThreadsHasNoPills() {
        #expect(threadPillsOf([chat("main"), chat("w1", lead: "main")], lead: "w1", now: now).isEmpty)
        #expect(threadPillsOf([chat("main")], lead: "main", now: now).isEmpty)
    }
}
