import Foundation
import LanternProtocol
import LanternSync

// The pills over a coordinator's message box, as the Mac's threads line shows them: one per open thread, with a dot for how it
// stands, the step it is on, and a thin bar of how far its own checklist has got. A thread with no checklist says its status only.

/// The dot on a pill.
public enum ThreadDot: Equatable, Sendable {
    /// Working now.
    case working
    /// Its turn ended with a background job still running: it waits on that.
    case parked
    /// Waiting on you (a question or an approval).
    case needsYou
    /// Ready to merge, or done.
    case done
}

/// One thread's pill.
public struct ThreadPill: Equatable, Identifiable, Sendable {
    public var id: String { slot }
    public let slot: String
    public let title: String
    public let dot: ThreadDot
    /// Under the name: "2 of 5 · Build the card…", "Needs you · Run the tests", "Ready to merge", "Working", "Done".
    public let text: String
    /// How far its checklist has got (0 to 1); nil with no checklist, and then there is no bar.
    public let fraction: Double?
}

/// The pills of chat `lead`'s open threads, in the order the Threads sheet groups them: waiting on you, ready to merge, working, the
/// rest. Empty for a chat that has none (or is a thread itself). `waiting` names what a thread that needs you asks.
public func threadPillsOf(_ chats: [RemoteChat], lead: String, now: Int, workingSince: [String: Int] = [:], waiting: [Waiting] = []) -> [ThreadPill] {
    guard let threads = threadsOf(chats, lead: lead, now: now, workingSince: workingSince, waiting: waiting) else { return [] }
    let bySlot = Dictionary(chats.map { ($0.slot, $0) }, uniquingKeysWith: { a, _ in a })
    return threads.groups.flatMap(\.rows).map { e in pill(e, progress: bySlot[e.slot]?.progress) }
}

private func pill(_ e: ThreadEntry, progress: RemoteThreadProgress?) -> ThreadPill {
    let total = progress?.total ?? 0
    let done = progress?.done ?? 0
    let fraction: Double? = total > 0 ? min(1, Double(done) / Double(total)) : nil
    let place = total > 0 && done < total ? "\(done + 1) of \(total) · " : ""
    let parked = progress?.parked == true && e.status != .working && e.status != .needsYou && !e.readyToMerge
    let dot: ThreadDot
    let text: String
    if e.status == .needsYou {
        dot = .needsYou
        text = e.asks.map { "Needs you · \($0)" } ?? "Needs you"
    } else if e.readyToMerge {
        dot = .done
        text = "Ready to merge"
    } else if parked {
        dot = .parked
        let job = progress?.waitingOn.flatMap { $0.isEmpty ? nil : $0 } ?? "a background job"
        text = "\(place)waiting on \(job)"
    } else if e.status == .working {
        dot = .working
        let step = progress?.step.flatMap { $0.isEmpty ? nil : $0 }
        text = step.map { "\(place)\($0)" } ?? "Working"
    } else {
        dot = .done
        text = e.label
    }
    return ThreadPill(slot: e.slot, title: e.title, dot: dot, text: text, fraction: fraction)
}
