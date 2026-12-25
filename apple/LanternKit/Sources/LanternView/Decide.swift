import Foundation
import LanternProtocol
import LanternSync

// Deciding: allowing takes a swipe (so a stray tap in a pocket can't run something on the Mac), what docks where the message box
// is, what a decision came to and when its screen goes, and what comes next when Home's Review goes through everything waiting
// (swipe.ts, ApprovalDock.tsx's docksInPlaceOfBox, DecideScreen.tsx's outcome and queue).

/// How far along the track the knob must be when it is let go: half way (a full-width swipe felt like too much).
public let swipeAllowAt = 0.5

/// How far along, from 0 to 1, a drag of `dx` points is on a track `track` points long.
public func swipeProgress(_ dx: Double, track: Double) -> Double {
    guard track > 0, dx.isFinite else { return 0 }
    return min(1, max(0, dx / track))
}

/// Whether letting go at `dx` allows.
public func swipeAllows(_ dx: Double, track: Double) -> Bool {
    swipeProgress(dx, track: track) >= swipeAllowAt
}

/// The tools whose asking never docks: a plan is read in the chat (as on the Mac).
private let staysInChat = ["ExitPlanMode"]

/// Whether a waiting prompt is asked where the message box is: a question, and a tool Claude wants to run whose whole input can be
/// read in the dock. An approval asked for by name is pinned over the box instead (`pinnedApproval`); a plan and a change too long
/// to read there stay in the chat as cards.
public func docksInPlaceOfBox(_ item: PromptItem) -> Bool {
    guard item.state == .open else { return false }
    if item.toolName == "AskUserQuestion" { return true }
    if isShapeCard(item.toolName) { return false }
    if staysInChat.contains(item.toolName) || approvalOf(item.toolName, item.input) != nil { return false }
    guard promptView(item.toolName, item.input).kind == .allow else { return false }
    guard let preview = diffPreviewOf(item.toolName, item.input) else { return true }
    return fitsInline(preview)
}

/// The approval asked for by name that waits in chat `slot`: the newest. It is pinned over the message box until it is answered, so
/// neither what comes after it nor the chat being loaded again can carry it away, and the box stays, since an approval can wait for
/// hours. The Mac's list of what waits is believed when the chat has lost it: Home shows that list, and the chat must show the same.
public func pinnedApproval(_ view: ChatView?, waiting: [Waiting], slot: String) -> PromptItem? {
    if let open = view?.openPrompts.last(where: { approvalOf($0.toolName, $0.input) != nil }) { return open }
    // One answered here stays on the list until the Mac has taken the answer.
    let answered = Set((view?.items ?? []).compactMap { if case let .prompt(p) = $0, p.state == .allowed || p.state == .denied { p.id } else { nil } })
    let listed = waiting.last { $0.slot == slot && approvalOf($0.toolName, $0.input) != nil && !answered.contains($0.requestId) }
    return listed.map { PromptItem(id: $0.requestId, toolName: $0.toolName, input: $0.input, state: .open, by: nil) }
}

/// What a decision came to. `elsewhere`: it left the Mac's list without this screen's answer coming back (`ours`: this phone had
/// sent one, and it went through even though the reply didn't).
public enum DecideOutcome: Equatable, Sendable {
    case none
    case sending
    /// `swiped`: allowed with the swipe (not a question's answers): it closes sooner.
    case done(allowed: Bool, swiped: Bool)
    case elsewhere(ours: Bool)
    case failed(String)

    /// It can still be answered here.
    public var isOpen: Bool {
        switch self {
        case .none, .sending, .failed: true
        case .done, .elsewhere: false
        }
    }
}

/// Once the Mac no longer lists it, it is answered, whatever this screen last heard: an answer that went through but whose reply
/// was lost lands in "failed" or stays "sending", and would otherwise keep a swipe up for ever.
public func outcomeWhenGone(_ o: DecideOutcome) -> DecideOutcome {
    switch o {
    case .done, .elsewhere: o
    case .none: .elsewhere(ours: false)
    case .sending, .failed: .elsewhere(ours: true)
    }
}

/// The answer went through. A reply that comes late, after the Mac stopped listing it, doesn't undo that.
public func outcomeWhenAnswered(_ o: DecideOutcome, allowed: Bool, swiped: Bool) -> DecideOutcome {
    if case .elsewhere = o { return o }
    return .done(allowed: allowed, swiped: swiped)
}

/// The answer didn't go.
public func outcomeWhenFailed(_ o: DecideOutcome, _ why: String) -> DecideOutcome {
    if case .elsewhere = o { return o }
    return .failed(why)
}

/// What the decision sheet shows while the phone has no word of the thing waiting: the Mac's list loaded and it isn't there
/// (answered already), still listening for the Mac's word (the spinner), or the wait ended with no word (offer to try again).
public enum UnansweredStance: Equatable, Sendable {
    case answered
    case listening
    case silent
}

/// `loaded` is the Mac's waiting list having come in; `gaveUp` is the few seconds' wait ending with no word of it.
public func unansweredStance(loaded: Bool, gaveUp: Bool) -> UnansweredStance {
    if loaded { return .answered }
    return gaveUp ? .silent : .listening
}

/// How long what it came to stays before the screen goes by itself: what this phone just did is short to read, a swipe closing to
/// a check says it all, and what someone else did is news, so it stays longer. Nil while it is open.
public func closeAfter(_ o: DecideOutcome) -> Duration? {
    switch o {
    case let .done(_, swiped): .milliseconds(swiped ? 1000 : 800)
    case .elsewhere: .milliseconds(1500)
    default: nil
    }
}

/// How long an approval's card stays on screen once it is swiped to allow: the track filling and the knob closing to a check take
/// about half a second, then a beat to see it. The Mac usually stops listing the ask before that is over, so the card is held
/// for this long from the swipe whatever the list says. The answer itself is not held: it goes at once. With Reduce Motion the
/// check just appears, so the beat is shorter.
public func answerHold(reduceMotion: Bool) -> Duration {
    reduceMotion ? .milliseconds(500) : .milliseconds(850)
}

/// What Home's Review opens first: the oldest thing waiting.
public func firstWaiting(_ waiting: [Waiting]) -> Waiting? {
    waiting.min { $0.at < $1.at }
}

/// In a queue, what comes after the one answered: the oldest other thing waiting.
public func nextWaiting(_ waiting: [Waiting], after requestId: String) -> Waiting? {
    firstWaiting(waiting.filter { $0.requestId != requestId })
}

/// "2 more waiting after this", or nil when nothing else waits.
public func moreWaitingWords(_ count: Int) -> String? {
    count > 0 ? "\(count) more waiting after this" : nil
}

/// A question prompt's answers, in its questions' order: what was typed (trimmed) wins over what was picked, several picks are
/// joined with ", ". Nil while any question has no answer.
public func answersFrom(_ questions: [Question], picks: [String: [String]], typed: [String: String]) -> [(String, String)]? {
    var out: [(String, String)] = []
    for q in questions {
        let text = typed[q.question]?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let answer = text.isEmpty ? (picks[q.question] ?? []).joined(separator: ", ") : text
        if answer.isEmpty { return nil }
        out.append((q.question, answer))
    }
    return out
}
