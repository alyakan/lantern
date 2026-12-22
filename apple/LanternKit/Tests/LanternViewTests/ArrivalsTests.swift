import LanternSync
import Testing
@testable import LanternView

private func you(_ id: String, sending: Bool = false) -> TimelineRow {
    var u = UserItem(id: id, text: id, at: nil, sentBy: nil)
    u.sending = sending
    return .user(u, showTime: false)
}

private func said(_ id: String, text: String = "hi") -> TimelineRow {
    .assistant(AssistantItem(id: id, text: text, streaming: true), files: [])
}

private func prompt(_ id: String, _ state: PromptState) -> TimelineRow {
    .prompt(PromptItem(id: id, toolName: "ExitPlanMode", input: nil, state: state, by: nil))
}

@Suite("How rows arrive in a chat")
struct ArrivalsTests {
    /// What the chat first draws, or a whole chat landing, is not an arrival: it just is.
    @Test func theFirstDrawIsNotAnimated() {
        var arrivals = Arrivals()
        let plan = arrivals.plan([you("a"), said("b"), said("c")])
        #expect(!plan.animate)
        #expect(plan.added.count == 3)
    }

    /// A row or two at the foot of a chat already drawn comes in with motion.
    @Test func aRowAtTheFootIsAnimated() {
        var arrivals = Arrivals()
        _ = arrivals.plan([you("a"), said("b")])
        let plan = arrivals.plan([you("a"), said("b"), said("c")])
        #expect(plan.animate)
        #expect(plan.added == ["a-c"])
        #expect(!plan.own)
    }

    /// A page of history, or the rest of a chat coming at once, is not animated (it flashed).
    @Test func aPageOfHistoryIsNot() {
        var arrivals = Arrivals()
        _ = arrivals.plan([you("z"), said("y")])
        let page = (0 ..< 20).map { said("old\($0)") }
        #expect(!arrivals.plan(page + [you("z"), said("y")]).animate)
    }

    /// A streaming reply's words change on every token: the same plan comes back, so nothing is animated or redrawn for it.
    @Test func streamingTextIsTheSamePlan() {
        var arrivals = Arrivals()
        _ = arrivals.plan([you("a")])
        let first = arrivals.plan([you("a"), said("b", text: "He")])
        let later = arrivals.plan([you("a"), said("b", text: "Hello there, this is long")])
        #expect(first == later)
        #expect(later.token == first.token)
    }

    /// Your own message, sent from this phone, is told apart from one that came from the Mac.
    @Test func yourOwnSendIsKnown() {
        var arrivals = Arrivals()
        _ = arrivals.plan([said("b")])
        #expect(arrivals.plan([said("b"), you("local-m-1", sending: true)]).own)
        #expect(!arrivals.plan([said("b"), you("local-m-1", sending: true), you("from-the-mac")]).own)
    }

    /// A prompt answered stays the same row but changes its shape, and that is animated (it swaps its open card for a small one).
    @Test func aRowThatChangesShapeIsAnimated() {
        var arrivals = Arrivals()
        let open = arrivals.plan([said("b"), prompt("p1", .open)])
        let answered = arrivals.plan([said("b"), prompt("p1", .allowed)])
        #expect(answered.animate)
        #expect(answered.token == open.token + 1)
        #expect(answered.added.isEmpty)
    }

    /// A reply that becomes the turn's summary keeps its place and is animated as a change.
    @Test func aReplyTurningIntoItsSummaryIsAChange() {
        var arrivals = Arrivals()
        let before = arrivals.plan([you("a"), said("b")])
        let summary = TimelineRow.summary(SummaryRow(item: AssistantItem(id: "b", text: "hi", streaming: false), chips: [], durationMs: 1000, files: [], result: TurnResult(tests: nil, files: [])))
        let after = arrivals.plan([you("a"), summary])
        #expect(after.token == before.token + 1)
        #expect(after.animate)
    }

    /// A card leaving (a prompt answered somewhere else is dropped from the list) is animated too.
    @Test func aRowLeavingIsAnimated() {
        var arrivals = Arrivals()
        _ = arrivals.plan([said("b"), prompt("p1", .open)])
        #expect(arrivals.plan([said("b")]).animate)
    }

    @Test func eachKindArrivesItsOwnWay() {
        #expect(you("a").arrival == .own)
        #expect(said("b").arrival == .reply)
        #expect(prompt("p", .open).arrival == .card)
        #expect(TimelineRow.day(key: "d", label: "Today").arrival == .quiet)
    }

    /// The chat is pulled to its foot only when it was at the foot, or the arrival is the reader's own message.
    @Test func followsTheFootOnlyWhenItWasThere() {
        #expect(Foot.pinned(distance: 0))
        #expect(Foot.pinned(distance: 60))
        #expect(!Foot.pinned(distance: 400))
        #expect(Foot.follows(pinned: true, own: false))
        #expect(!Foot.follows(pinned: false, own: false))
        #expect(Foot.follows(pinned: false, own: true))
    }
}
