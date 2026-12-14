import Foundation
import LanternProtocol
import LanternSync

// A chat's threads, as the Mac's line over its message box shows them: the chats it started to work on parts of its job in
// parallel, grouped as the Claude app's Threads are (Waiting on you, Working, Idle). A thread links back to the chat that
// started it.

/// One thread in the list.
public struct ThreadEntry: Equatable, Identifiable, Sendable {
    public var id: String { slot }
    public let slot: String
    /// Its name, without its role at the front.
    public let title: String
    /// The role it was started in ("Reviewer"), when it has one.
    public let role: String?
    public let status: ChatStatus
    /// What it is doing, in a word or two: "Needs you", "Working", "Done", "Asleep", "Stopped".
    public let label: String
    /// What it last said or is doing, when the Mac sent it.
    public let line: String?
    /// How long it has been working ("14 min"), for a working thread.
    public let when: String?
}

public struct ThreadGroup: Equatable, Identifiable, Sendable {
    public var id: String { title }
    public let title: String
    public let rows: [ThreadEntry]
}

public struct ChatThreads: Equatable, Sendable {
    public let groups: [ThreadGroup]
    /// "3 threads · 1 needs you · 2 working": the line over the box.
    public let line: String
    /// How many threads wait on you.
    public let needsYou: Int
}

/// The threads of chat `lead`, grouped; nil when it has none (or is a thread itself, which has none).
public func threadsOf(_ chats: [RemoteChat], lead: String, now: Int, workingSince: [String: Int] = [:]) -> ChatThreads? {
    guard let owner = chats.first(where: { $0.slot == lead }), owner.lead == nil else { return nil }
    let mine = chats.filter { $0.lead == lead && $0.slot != lead }
    guard !mine.isEmpty else { return nil }
    func entry(_ c: RemoteChat) -> ThreadEntry {
        let role = clean(c.role)
        let label = switch c.status {
        case .needsYou: "Needs you"
        case .working: "Working"
        case .asleep: "Asleep"
        case .ended: "Stopped"
        default: "Done"
        }
        let spent = c.status == .working ? ago(workingSince[c.slot] ?? c.activeAt, now: now) : "now"
        return ThreadEntry(slot: c.slot, title: clean(withoutRole(c.title ?? "", role)) ?? role ?? "A thread", role: role, status: c.status, label: label,
                           line: clean(c.preview), when: spent == "now" ? nil : spent)
    }
    let waiting = mine.filter { $0.status == .needsYou }.map(entry)
    let working = mine.filter { $0.status == .working }.map(entry)
    let idle = mine.filter { $0.status != .needsYou && $0.status != .working }.map(entry)
    let groups = [("Waiting on you", waiting), ("Working", working), ("Idle", idle)].filter { !$0.1.isEmpty }.map { ThreadGroup(title: $0.0, rows: $0.1) }
    return ChatThreads(groups: groups, line: threadsLine(total: mine.count, working: working.count, needsYou: waiting.count), needsYou: waiting.count)
}

/// The chat a thread was started from, for its link back: nil for a chat that isn't a thread, or whose chat was closed.
public struct ThreadParent: Equatable, Sendable {
    public let slot: String
    public let title: String

    public init(slot: String, title: String) {
        self.slot = slot
        self.title = title
    }
}

public func threadParentOf(_ chats: [RemoteChat], slot: String) -> ThreadParent? {
    guard let lead = chats.first(where: { $0.slot == slot })?.lead, lead != slot, let parent = chats.first(where: { $0.slot == lead }) else { return nil }
    return ThreadParent(slot: parent.slot, title: clean(parent.title) ?? "New chat")
}

/// What a chat screen shows for the chat that was opened: the chat at its root, and the threads pushed on top of it.
public struct ThreadStack: Equatable, Sendable {
    public let root: String?
    public let threads: [String]

    public init(root: String?, threads: [String]) {
        self.root = root
        self.threads = threads
    }
}

/// A thread opens on top of the chat that started it (while that chat is open), so Back goes to that chat; anything else opens
/// on its own. Threads are one level deep, so the stack is at most one thread.
public func threadStack(open: String?, chats: [RemoteChat]) -> ThreadStack {
    guard let open else { return ThreadStack(root: nil, threads: []) }
    if let parent = threadParentOf(chats, slot: open) { return ThreadStack(root: parent.slot, threads: [open]) }
    return ThreadStack(root: open, threads: [])
}

private func clean(_ s: String?) -> String? {
    guard let t = s?.trimmingCharacters(in: .whitespacesAndNewlines), !t.isEmpty else { return nil }
    return t
}

/// A thread's question, waiting on you: which thread, its name, and the prompt to dock.
public struct ThreadQuestion: Equatable, Sendable {
    public let slot: String
    public let title: String
    public let prompt: PromptItem
}

/// The oldest question one of chat `lead`'s threads waits on you to answer (from what waits in every chat, as Needs you gets
/// it), to dock in the lead's chat where its box is, as the Mac does: you are looking there, not at the thread. Only questions:
/// a thread's ask to run something stays in the thread. Nil when none waits, or `lead` is a thread itself.
public func threadQuestionOf(_ chats: [RemoteChat], waiting: [Waiting], lead: String) -> ThreadQuestion? {
    guard let owner = chats.first(where: { $0.slot == lead }), owner.lead == nil else { return nil }
    let mine = Dictionary(chats.filter { $0.lead == lead && $0.slot != lead }.map { ($0.slot, $0) }, uniquingKeysWith: { a, _ in a })
    guard let w = waiting.filter({ $0.toolName == "AskUserQuestion" && mine[$0.slot] != nil }).min(by: { $0.at < $1.at }), let thread = mine[w.slot] else { return nil }
    let role = clean(thread.role)
    let title = clean(withoutRole(thread.title ?? "", role)) ?? role ?? "A thread"
    return ThreadQuestion(slot: w.slot, title: title, prompt: PromptItem(id: w.requestId, toolName: w.toolName, input: w.input, state: .open, by: nil))
}
