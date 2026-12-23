import LanternProtocol
import LanternSync
import Testing
@testable import LanternView

// A reply that comes while the chat is open on the phone is drawn as it comes, in a long chat whose project has a post-hook.

private func push(_ seq: Int, _ e: RemoteEvent) -> SyncAction {
    .pushed(.event(.init(event: e, seq: seq, slot: "a")))
}

private func page(_ seq: Int, _ events: [RemoteEvent], page: Int = 0, done: Bool) -> SyncAction {
    .pushed(.reset(.init(done: done, events: events, hidden: 0, page: page, seq: seq, slot: "a")))
}

private let hookEvent = RemoteEvent.hookTurn(.init(text: "Update the brain if needed"))

/// A history that ends in an answer, its hook and the hook's reply, with no turn end (a history has none).
private let history: [RemoteEvent] = [
    .userText(.init(at: 1, images: nil, sentBy: "phone-abc:c1", text: "first")),
    .assistantText(.init(blockId: "a1", text: "First answer.")),
    hookEvent,
    .assistantText(.init(blockId: "h1", text: "The brain is updated.")),
]

/// What the next message brings: the echo of what this phone sent, the answer's steps and words, the hook and the end.
private let live: [RemoteEvent] = [
    .userText(.init(at: 5, images: nil, sentBy: "phone-abc:c2", text: "second")),
    .toolStarted(.init(name: "Read", summary: "a.ts", toolUseId: "t9")),
    .toolFinished(.init(isError: false, toolUseId: "t9")),
    .textDelta(.init(blockId: "a2", text: "Second")),
    .assistantText(.init(blockId: "a2", text: "Second answer.")),
    hookEvent,
    .assistantText(.init(blockId: "h2", text: "Nothing new.")),
    .turnDone(.init(contextWindow: nil, durationMs: 100, isError: false, result: "done")),
]

/// What the timeline draws outside any hook row: its steps and words (a hook row's own are not counted).
private func outsideHooks(_ items: [Item]) -> (steps: Int, said: [String]) {
    var steps = 0
    var said: [String] = []
    for row in timeline(items, working: true) {
        switch row {
        case let .steps(s): steps += s.entries.count
        case let .assistant(a, _): said.append(a.text)
        default: break
        }
    }
    return (steps, said)
}

private func hookSaid(_ items: [Item]) -> [String] {
    timeline(items, working: true).compactMap { if case let .hook(h) = $0 { h.said } else { nil } }
}

@Suite("A reply while the chat is open")
struct LiveReplyTests {
    /// After a reload the last hook run is still open (a history has no turn ends); the next message, sending or sent, closes it,
    /// so the answer is never folded into the hook's row.
    @Test func isDrawnOutsideTheLastHooksRowWhileTheMessageIsStillSending() {
        var s = reduce(SyncState(), page(10, history, done: true))
        s = reduce(s, .sending(slot: "a", clientId: "c2", text: "second", at: 5))
        // The echo is never applied here at first: the message stays sending while the answer's events come.
        var seq = 11
        for e in live.dropFirst().prefix(4) {
            s = reduce(s, push(seq, e))
            seq += 1
            let items = s.views["a"]?.items ?? []
            if case let .user(u)? = items.first(where: { $0.id == "local-c2" }) { #expect(u.sending) }
            let drawn = outsideHooks(items)
            #expect(!hookSaid(items).contains { $0.contains("Second") }, "folded into the hook row after \(e)")
            switch e {
            case .toolStarted, .toolFinished: #expect(drawn.steps >= 1, "steps folded into the hook after \(e)")
            case .assistantText: #expect(drawn.said.contains("Second answer."))
            default: break
            }
        }
    }

    @Test func isDrawnOutsideTheLastHooksRowAtEachStepWithTheEchoToo() {
        var s = reduce(SyncState(), page(10, history, done: true))
        s = reduce(s, .sending(slot: "a", clientId: "c2", text: "second", at: 5))
        var seq = 11
        for e in live {
            s = reduce(s, push(seq, e))
            seq += 1
            let items = s.views["a"]?.items ?? []
            let drawn = outsideHooks(items)
            switch e {
            case .toolStarted, .toolFinished: #expect(drawn.steps >= 1, "steps folded into the hook after \(e)")
            case .assistantText(let t) where t.blockId == "a2": #expect(drawn.said.contains("Second answer."))
            default: break
            }
            #expect(!hookSaid(items).contains("Second answer."))
        }
        #expect(hookSaid(s.views["a"]?.items ?? []).last == "Nothing new.")
    }

    /// The first page of a reset has come and the rest has not: the answer that arrives live is drawn, not held back.
    @Test func isDrawnWhileAResetIsBetweenPages() {
        var s = reduce(SyncState(), page(10, history, done: false))
        var hold = PageHold()
        _ = hold.items(s.views["a"]!, now: 0)
        var seq = 11
        var now = 100
        for e in live {
            s = reduce(s, push(seq, e))
            seq += 1
            now += 100
            let shown = hold.items(s.views["a"]!, now: now)
            if case .assistantText = e { #expect(shown.contains { $0.id == "a2" }, "answer hidden by the page hold") }
        }
        // Steady live events never let the stall escape fire: the answer was still drawn at the end.
        #expect(hold.items(s.views["a"]!, now: now + 100).contains { $0.id == "a2" })
    }

    /// The rest of the pages, when they do come, keep the answer.
    @Test func keepsTheAnswerWhenTheLastPageComes() {
        var s = reduce(SyncState(), page(10, Array(history.prefix(2)), done: false))
        var hold = PageHold()
        _ = hold.items(s.views["a"]!, now: 0)
        s = reduce(s, push(11, live[0]))
        s = reduce(s, push(12, live[4]))
        s = reduce(s, page(10, Array(history.suffix(2)), page: 1, done: true))
        #expect(hold.items(s.views["a"]!, now: 500).contains { $0.id == "a2" })
    }
}
