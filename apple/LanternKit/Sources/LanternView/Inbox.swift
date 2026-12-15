import Foundation
import LanternProtocol

// The inbox in a chat's bar: the other chats that need you, and those at work, so the next one is a tap away without going
// back to the list.

/// A chat in the inbox: its name and project, and what it asks or is doing.
public struct InboxEntry: Equatable, Identifiable, Sendable {
    public var id: String { slot }
    public let slot: String
    public let title: String
    /// Its project's name ("" when it has none).
    public let project: String
    public let projectColor: String?
    /// What it asks ("Push the tag · 2 more"), or what it is doing.
    public let line: String
    /// How long it has been at it, for a working chat ("14 min").
    public let when: String?
    /// Paused after its cap of automatic turns: the row has Continue, which sends its threads' notes that wait.
    public var paused = false
}

/// What a chat paused after its cap of automatic turns says (the Mac counts them: 30 in a row, with nothing from the user).
public let autoPausedText = "Paused after 30 turns on its own."

/// The line over a chat's box while it is paused after its cap of automatic turns, with Continue beside it; nil when it isn't,
/// or the Mac can't take Continue (it doesn't list "autoturns").
public func autoPausedLine(_ chat: RemoteChat?, features: Set<String>) -> String? {
    guard let chat, chat.autoPaused == true, chat.status == .idle, features.contains("autoturns") else { return nil }
    return "\(autoPausedText) Continue?"
}

public struct Inbox: Equatable, Sendable {
    /// What waits on you, the longest waiting first.
    public let needsYou: [InboxEntry]
    /// What is at work, the longest at it first (so the list holds still while they go on).
    public let working: [InboxEntry]
    /// What the button's badge says: how many chats need you.
    public var count: Int { needsYou.count }
    public var isEmpty: Bool { needsYou.isEmpty && working.isEmpty }
}

/// The inbox for a chat's bar, leaving out the chat that is `open` (you are in it already).
public func inboxOf(_ chats: [RemoteChat], waiting: [Waiting], now: Int, workingSince: [String: Int] = [:], open: String?) -> Inbox {
    let bySlot = Dictionary(chats.map { ($0.slot, $0) }, uniquingKeysWith: { a, _ in a })
    func titleOf(_ c: RemoteChat?, fallback: String?) -> String {
        c?.title.flatMap { trimmedText($0) } ?? fallback.flatMap { trimmedText($0) } ?? "A chat"
    }
    func entry(_ slot: String, _ c: RemoteChat?, line: String, when: String?, fallback: String? = nil) -> InboxEntry {
        InboxEntry(slot: slot, title: titleOf(c, fallback: fallback), project: c?.project.flatMap { trimmedText($0) } ?? "",
                   projectColor: projectColorOf(c?.projectColor), line: line, when: when)
    }

    // What waits, a chat at a time, at the place of its oldest prompt.
    var asked: [String] = []
    var asks: [String: [Card]] = [:]
    for card in cards(waiting, chats: chats) where card.waiting.slot != open {
        if asks[card.waiting.slot] == nil { asked.append(card.waiting.slot) }
        asks[card.waiting.slot, default: []].append(card)
    }
    var needsYou = asked.map { slot -> InboxEntry in
        let list = asks[slot] ?? []
        let first = list.first.map { $0.view.title } ?? ""
        let line = list.count > 1 ? "\(first) · \(list.count - 1) more" : first
        return entry(slot, bySlot[slot], line: line.isEmpty ? "Waiting for you" : line, when: nil, fallback: list.first?.waiting.chatTitle)
    }
    // A chat the Mac marks as needing you, with nothing in hand on this phone yet.
    for c in chats where c.status == .needsYou && c.slot != open && asks[c.slot] == nil {
        needsYou.append(entry(c.slot, c, line: "Waiting for you", when: nil))
    }
    // A chat paused after its cap of automatic turns: its threads' notes wait for the user's Continue.
    for c in chats where c.autoPaused == true && c.status == .idle && c.slot != open && asks[c.slot] == nil {
        var e = entry(c.slot, c, line: autoPausedText, when: nil)
        e.paused = true
        needsYou.append(e)
    }

    let working = chats
        .filter { $0.status == .working && $0.slot != open && asks[$0.slot] == nil }
        .map { (chat: $0, since: workingSince[$0.slot] ?? $0.activeAt) }
        .sorted { $0.since < $1.since }
        .map { w -> InboxEntry in
            let spent = ago(w.since, now: now)
            return entry(w.chat.slot, w.chat, line: w.chat.preview.flatMap { trimmedText($0) } ?? "Working", when: spent == "now" ? nil : spent)
        }
    return Inbox(needsYou: needsYou, working: working)
}

private func trimmedText(_ s: String) -> String? {
    let t = s.trimmingCharacters(in: .whitespacesAndNewlines)
    return t.isEmpty ? nil : t
}
