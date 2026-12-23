import Foundation
import LanternProtocol
import LanternSync

// The cards over a chat's box for what needs you, as the Mac's ask cards show them: a thread's question, a branch that waits on
// your merge, a thread that stopped on an error. Nothing else gets a card: a thread at work, or done, or stopped on purpose never
// does, so there is no "+N" to count.

/// What a card asks of you.
public enum ThreadAskKind: Equatable, Sendable {
    /// A question to answer.
    case question
    /// A tool it wants to use.
    case approval
    /// Its branch is ready to merge.
    case merge
    /// It stopped on an error.
    case failed
}

/// What the card's button does.
public enum ThreadAskAction: Equatable, Sendable {
    /// Opens its question where the box is.
    case answer
    /// Opens the Ready to merge sheet.
    case merge
    /// Opens the thread's chat.
    case look

    public var label: String {
        switch self {
        case .answer: "Answer"
        case .merge: "Merge…"
        case .look: "Look"
        }
    }
}

/// One thread that needs you: who, the words, and the button.
public struct ThreadAsk: Equatable, Identifiable, Sendable {
    public var id: String { "\(kind):\(slot)" }
    public let slot: String
    public let title: String
    public let kind: ThreadAskKind
    /// The question, the tool it wants, or what the branch adds.
    public let text: String
    public let action: ThreadAskAction

    /// Who asks, over the words: "Ship card asks", "Ship card · Ready to merge", "Ship card · Stopped".
    public var kicker: String {
        switch kind {
        case .question: "\(title) asks"
        case .approval: "\(title) needs you"
        case .merge: "\(title) · Ready to merge"
        case .failed: "\(title) · Stopped"
        }
    }
}

/// The cards for chat `lead`'s threads, in the order they matter: what Claude asked (oldest first), then merges, then failures.
/// Empty when nothing needs you, and for a chat that has no threads (or is a thread itself). A thread the user marked done has none.
public func threadAsksOf(_ chats: [RemoteChat], lead: String, now: Int, workingSince: [String: Int] = [:], waiting: [Waiting] = []) -> [ThreadAsk] {
    guard let threads = threadsOf(chats, lead: lead, now: now, workingSince: workingSince, waiting: waiting) else { return [] }
    let asking = Dictionary(waiting.map { ($0.slot, $0) }, uniquingKeysWith: { a, b in a.at <= b.at ? a : b })
    let rows = threads.groups.flatMap(\.rows)
    let asks = rows.filter { $0.status == .needsYou }.sorted { (asking[$0.slot]?.at ?? .max) < (asking[$1.slot]?.at ?? .max) }.map { e -> ThreadAsk in
        let question = asking[e.slot]?.toolName == "AskUserQuestion"
        return ThreadAsk(slot: e.slot, title: e.title, kind: question ? .question : .approval, text: e.asks ?? "Needs you", action: question ? .answer : .look)
    }
    // A thread folded under Resolved still asks for its merge: the branch waits on you all the same.
    let merges = (rows + threads.resolved).filter { $0.status != .needsYou && $0.readyToMerge }.map {
        ThreadAsk(slot: $0.slot, title: $0.title, kind: .merge, text: $0.line ?? "Its branch is ready to merge.", action: .merge)
    }
    let failed = rows.filter { $0.status != .needsYou && !$0.readyToMerge && $0.failed }.map {
        ThreadAsk(slot: $0.slot, title: $0.title, kind: .failed, text: "It stopped on an error.", action: .look)
    }
    return asks + merges + failed
}

/// Which card of a stack is on show: the one the user is on (`current`, a card's id) while it is still there, else the place it was
/// at (`was`) kept inside the stack, so a card going away shows its neighbour and not a jump to the first.
public func stackIndex(ids: [String], current: String?, was: Int) -> Int {
    if let current, let at = ids.firstIndex(of: current) { return at }
    return max(0, min(was, ids.count - 1))
}

/// What a stack remembers of each card (its height) keeps only the cards that are still there: one answered or gone leaves nothing
/// behind, so the table never grows past the asks it has.
public func keepingCards<V>(_ remembered: [String: V], ids: [String]) -> [String: V] {
    let live = Set(ids)
    return remembered.filter { live.contains($0.key) }
}
