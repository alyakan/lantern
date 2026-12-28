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

/// A history that ends in an answer, its hook and the hook's reply, with no turn end, as one made from claude's own transcript
/// has it (a chat the Mac saved itself keeps the ends, see `ended`).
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
        case let .assistant(a, _, _): said.append(a.text)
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
    /// A message still sending is under what the Mac tells meanwhile, which happened before the Mac had it: the last hook's
    /// words stay the hook's. Its echo comes before anything of its own turn (the Mac tells of a message before Claude has it).
    @Test func waitsUnderWhatTheLastHookStillSays() {
        var s = reduce(SyncState(), page(10, history, done: true))
        s = reduce(s, .sending(slot: "a", clientId: "c2", text: "second", at: 5))
        s = reduce(s, push(11, .assistantText(.init(blockId: "h1b", text: "And saved."))))
        let items = s.views["a"]?.items ?? []
        #expect(items.last?.id == "local-c2")
        #expect(hookSaid(items).last?.hasSuffix("And saved.") == true && !outsideHooks(items).said.contains("And saved."))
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

/// What the Mac sends of a chat it saved: a post-hook's turn has its end, after the hook's words.
private let ended: [RemoteEvent] = history + [.turnDone(.init(contextWindow: nil, durationMs: 200, isError: false, result: nil))]

/// A turn claude starts by itself (a background job finished): no message of anyone's begins it.
private let wake: [RemoteEvent] = [
    .sessionStarted(.init(sessionId: "s")),
    .toolStarted(.init(name: "Read", summary: "log", toolUseId: "w9")),
    .toolFinished(.init(isError: false, toolUseId: "w9")),
    .textDelta(.init(blockId: "w1", text: "The job")),
    .assistantText(.init(blockId: "w1", text: "The job is done.")),
    .turnDone(.init(contextWindow: nil, durationMs: 300, isError: false, result: nil)),
]

/// Where the reply claude started by itself is drawn: as its own, or in the hook's row.
private func wakeIsItsOwn(_ items: [Item]) -> Bool {
    outsideHooks(items).said.contains { $0.hasPrefix("The job") } && !hookSaid(items).contains { $0.contains("The job") }
}

@Suite("A turn claude starts by itself after a post-hook")
struct SelfStartedTurnTests {
    /// The end the Mac saved is all that says the hook is over: no message of anyone's comes before the new reply.
    @Test func isDrawnAsItsOwnAsItStreamsAndAfterReopening() {
        var s = reduce(SyncState(), page(10, ended, done: true))
        for (n, e) in wake.enumerated() {
            s = reduce(s, push(11 + n, e))
            if case .textDelta = e { #expect(wakeIsItsOwn(s.views["a"]?.items ?? []), "while it streams") }
        }
        #expect(wakeIsItsOwn(s.views["a"]?.items ?? []), "when it ended")
        // Opened again: the Mac sends the same events as history.
        s = reduce(s, page(20, ended + wake, done: true))
        #expect(wakeIsItsOwn(s.views["a"]?.items ?? []), "after reopening")
    }
}
