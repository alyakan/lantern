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
    /// Its name: the area it owns. (An older Mac also sends a role; a thread has none, so it isn't shown.)
    public let title: String
    public let status: ChatStatus
    /// What it is doing, in a word or two: "Needs you", "Working", "Done", "Asleep", "Stopped".
    public let label: String
    /// What it last said or is doing, when the Mac sent it.
    public let line: String?
    /// How long it has been working ("14 min"), for a working thread.
    public let when: String?
    /// The user marked it done: it is listed under Resolved, and can be reopened.
    public let resolved: Bool
    /// A merge proposal for it waits for the user (approved on the Mac).
    public let readyToMerge: Bool
    /// Waiting on you: what it asks ("Remember the email?"), or the tool it wants to use; nil otherwise.
    public var asks: String? = nil
    /// Its session ended on its own with an error (the Mac says so), and it isn't resolved.
    public var failed: Bool = false
    /// How far its own checklist has got, when it has one.
    public var steps: ThreadSteps? = nil
    /// How long it has worked, or how long ago it last did something, in the fewest letters ("12m", "3d"); nil while it waits on
    /// you, and when that isn't known.
    public var last: String? = nil
    /// It has gone on since this phone last showed it.
    public var unread: Bool = false

    /// The mark before its name: the group it is listed under, in the same order of what matters (see `threadsOf`).
    public var mark: ThreadMark {
        if status == .needsYou { return .waiting }
        if resolved { return .resolved }
        if readyToMerge { return .ready }
        if status == .working { return .working(steps?.fraction) }
        return failed ? .failed : .idle
    }

    /// What hangs under its row, at most one thing: what you can do about it, else how far it has got.
    public var tag: ThreadTag? {
        switch mark {
        case .waiting: .answer
        case .ready: .merge
        case .working: steps.map { .steps("\($0.done) of \($0.total) \($0.total == 1 ? "step" : "steps")") }
        // Marked done with its merge still open: that is yours to answer all the same.
        case .resolved: readyToMerge ? .merge : nil
        case .failed, .idle: nil
        }
    }
}

/// A thread's checklist, counted.
public struct ThreadSteps: Equatable, Sendable {
    public let done: Int
    public let total: Int

    /// Nil for a checklist with nothing on it.
    init?(_ p: RemoteThreadProgress?) {
        guard let p, p.total > 0 else { return nil }
        total = p.total
        done = min(max(p.done, 0), p.total)
    }

    public var fraction: Double { Double(done) / Double(total) }
}

/// How a thread stands, as the mark before its name draws it.
public enum ThreadMark: Equatable, Sendable {
    case waiting
    case ready
    /// How much of its checklist is done; nil without one.
    case working(Double?)
    case failed
    case idle
    case resolved
}

public enum ThreadTag: Equatable, Sendable {
    case answer
    case merge
    case steps(String)
}

public struct ThreadGroup: Equatable, Identifiable, Sendable {
    public var id: String { title }
    public let title: String
    public let rows: [ThreadEntry]

    public init(title: String, rows: [ThreadEntry]) {
        self.title = title
        self.rows = rows
    }
}

public struct ChatThreads: Equatable, Sendable {
    /// The threads still open, grouped: Waiting on you, Working, Ready to merge, Idle.
    public let groups: [ThreadGroup]
    /// The threads the user marked done, oldest first: folded away at the foot of the sheet.
    public let resolved: [ThreadEntry]
    /// "3 threads · 1 needs you · 2 working": the line over the box.
    public let line: String
    /// How many threads wait on you.
    public let needsYou: Int
    /// How many wait on a merge (a thread folded under Resolved still counts: its merge is the user's to answer).
    public let ready: Int
    /// How many stopped on an error.
    public let failed: Int
}

/// What a thread waiting on you asks: its question's words, or what it wants to do. Nil when nothing of it waits.
func asksOf(_ slot: String, waiting: [Waiting]) -> String? {
    guard let w = waiting.filter({ $0.slot == slot }).min(by: { $0.at < $1.at }) else { return nil }
    // "Remember the email?", "Run the login form's tests", "Change Store.swift?"
    return promptView(w.toolName, w.input).title
}

private func threadEntry(_ c: RemoteChat, now: Int, workingSince: [String: Int], waiting: [Waiting] = [], seen: [String: Int]? = nil) -> ThreadEntry {
    let label = switch c.status {
    case .needsYou: "Needs you"
    case .working: "Working"
    case .asleep: "Asleep"
    case .ended: "Stopped"
    default: "Done"
    }
    let spent = c.status == .working ? ago(workingSince[c.slot] ?? c.activeAt, now: now) : "now"
    return ThreadEntry(slot: c.slot, title: clean(c.title) ?? "A thread", status: c.status, label: label,
                       line: plainStatus(c), when: spent == "now" ? nil : spent, resolved: c.resolved == true, readyToMerge: c.readyToMerge == true,
                       asks: c.status == .needsYou ? asksOf(c.slot, waiting: waiting) : nil,
                       failed: c.failed == true && c.resolved != true && c.status == .ended,
                       steps: ThreadSteps(c.progress),
                       last: c.status == .working ? (spent == "now" ? nil : short(spent)) : c.status == .needsYou || c.activeAt <= 0 ? nil : short(ago(c.activeAt, now: now)),
                       unread: c.resolved != true && isUnread(c, seen: seen))
}

/// The threads of chat `lead`, grouped; nil when it has none (or is a thread itself, which has none). A thread the user marked
/// resolved leaves the groups (and the line's count) for `resolved`. A thread whose merge proposal is open is Ready to merge,
/// even while it goes on working, unless it asks you something.
public func threadsOf(_ chats: [RemoteChat], lead: String, now: Int, workingSince: [String: Int] = [:], waiting: [Waiting] = [], seen: [String: Int]? = nil) -> ChatThreads? {
    guard let owner = chats.first(where: { $0.slot == lead }), owner.lead == nil else { return nil }
    // Oldest first, always: a row moves only when its group changes, never because its thread did something.
    let mine = chats.filter { $0.lead == lead && $0.slot != lead }.sorted(by: startedBefore)
    guard !mine.isEmpty else { return nil }
    func entry(_ c: RemoteChat) -> ThreadEntry { threadEntry(c, now: now, workingSince: workingSince, waiting: waiting, seen: seen) }
    // As the Mac groups them: needing you beats everything (a resolved thread that needs you isn't folded away), then a merge
    // to approve, then working, then idle.
    let waitingChats = mine.filter { $0.status == .needsYou }
    let open = mine.filter { $0.resolved != true || $0.status == .needsYou }
    let ready = open.filter { $0.readyToMerge == true && $0.status != .needsYou }
    let others = open.filter { c in c.status != .needsYou && !ready.contains { $0.slot == c.slot } }
    let waiting = waitingChats.map(entry)
    let working = others.filter { $0.status == .working }.map(entry)
    let idle = others.filter { $0.status != .working }.map(entry)
    let groups = [("Waiting on you", waiting), ("Ready to merge", ready.map(entry)), ("Working", working), ("Idle", idle)].filter { !$0.1.isEmpty }.map { ThreadGroup(title: $0.0, rows: $0.1) }
    let resolved = mine.filter { $0.resolved == true && $0.status != .needsYou }.map(entry)
    // A thread marked done whose branch still waits on a merge folds away, but the merge is still the user's to answer: it is
    // counted, in the line and the button's tint, and has its card.
    let owed = ready.count + resolved.filter { $0.readyToMerge }.count
    let stopped = others.filter { $0.status == .ended && $0.failed == true }.count
    return ChatThreads(groups: groups, resolved: resolved, line: open.isEmpty ? "\(resolved.count) resolved" : threadsLine(total: open.count, working: working.count, needsYou: waiting.count, ready: owed, failed: stopped),
                       needsYou: waiting.count, ready: owed, failed: stopped)
}

/// The list as it was for the threads being marked done or open again (`marking`: which they are to be), so a row keeps its place
/// until it has said that it is done.
public func beforeMarking(_ chats: [RemoteChat], _ marking: [String: Bool]) -> [RemoteChat] {
    guard !marking.isEmpty else { return chats }
    return chats.map { c in
        guard let done = marking[c.slot] else { return c }
        var before = c
        before.resolved = !done
        return before
    }
}

/// The threads a search finds, by name or by what their row says, in the order they are listed; everything for an empty search.
public func threadsMatching(_ query: String, in rows: [ThreadEntry]) -> [ThreadEntry] {
    let words = query.split(whereSeparator: \.isWhitespace)
    return words.isEmpty ? rows : rows.filter { row in
        let text = [row.title, row.asks, row.line].compactMap(\.self).joined(separator: " ")
        return words.allSatisfy { text.localizedStandardContains($0) }
    }
}

/// How the Threads button in a chat's bar stands: the colour of its dot, and the line it is named after.
public enum ThreadsTint: Equatable, Sendable {
    /// A thread waits on you: saffron.
    case needsYou
    /// None waits on you, one is working.
    case working
    /// All idle (or only other chats): muted.
    case idle
}

public struct ThreadsButtonState: Equatable, Sendable {
    /// The open threads (or, for a chat with only other chats beside it, those chats).
    public let count: Int
    public let tint: ThreadsTint
    /// The line the button is named after: "3 threads · 1 needs you · 2 working".
    public let line: String
    /// A thread is at work.
    public let working: Bool

    public init(count: Int, tint: ThreadsTint, line: String, working: Bool = false) {
        self.count = count
        self.tint = tint
        self.line = line
        self.working = working
    }
}

/// The button in a chat's bar: nil when it has neither threads nor other chats. The count is the threads still open (the rows of
/// the groups, not the resolved); tint comes from the same threads, so the other chats of a coordinator's project only count when
/// there are no threads, and then stay muted.
public func threadsButtonOf(threads: ChatThreads?, others: [ThreadEntry]) -> ThreadsButtonState? {
    if let threads {
        let rows = threads.groups.flatMap(\.rows)
        let working = rows.contains { $0.status == .working }
        // Amber for anything that needs you: a question, a merge, a thread that stopped on an error.
        let tint: ThreadsTint = threads.needsYou + threads.ready + threads.failed > 0 ? .needsYou : working ? .working : .idle
        return ThreadsButtonState(count: rows.count, tint: tint, line: threads.line, working: working)
    }
    guard !others.isEmpty else { return nil }
    return ThreadsButtonState(count: others.count, tint: .idle, line: otherChatsLine(others.count))
}

/// A thread a coordinator suggested, waiting for the user to start or dismiss it.
public struct SuggestedThread: Equatable, Identifiable, Sendable {
    public let id: String
    public let name: String
    public let why: String

    public init(id: String, name: String, why: String) {
        self.id = id
        self.name = name
        self.why = why
    }
}

/// The threads chat `lead` suggested that wait for the user; none for a thread (which has no threads of its own).
public func suggestionsOf(_ chats: [RemoteChat], lead: String) -> [SuggestedThread] {
    guard let owner = chats.first(where: { $0.slot == lead }), owner.lead == nil else { return [] }
    return (owner.suggestions ?? []).compactMap { s in
        guard let name = clean(s.name) else { return nil }
        return SuggestedThread(id: s.id, name: name, why: clean(s.why) ?? "")
    }
}

/// The chat that is `project`'s coordinator, nil for a project without one. A project is its coordinator's conversation: opening
/// the project opens this chat.
public func coordinatorOf(_ chats: [RemoteChat], project: String) -> String? {
    chats.first { $0.coordinator == true && $0.lead == nil && ($0.project ?? "") == project }?.slot
}

/// Whether a chat of `project` is its coordinator already.
public func hasCoordinator(_ chats: [RemoteChat], project: String) -> Bool {
    coordinatorOf(chats, project: project) != nil
}

/// The chats that sit beside a coordinator in its project without being its threads (a routine's chat, say): the project's page
/// is gone, so the coordinator's Threads sheet lists them. Empty for a chat that isn't a coordinator. Needing you first, then
/// working, then the rest, each oldest first (a row moves only when its chat changes group).
public func otherChatsOf(_ chats: [RemoteChat], coordinator: String, now: Int, workingSince: [String: Int] = [:], seen: [String: Int]? = nil) -> [ThreadEntry] {
    guard let owner = chats.first(where: { $0.slot == coordinator }), owner.coordinator == true, owner.lead == nil else { return [] }
    let project = owner.project ?? ""
    func rank(_ c: RemoteChat) -> Int { c.status == .needsYou ? 0 : c.status == .working ? 1 : 2 }
    return chats
        .filter { $0.slot != coordinator && $0.lead == nil && ($0.project ?? "") == project }
        .sorted { rank($0) != rank($1) ? rank($0) < rank($1) : startedBefore($0, $1) }
        .map { threadEntry($0, now: now, workingSince: workingSince, seen: seen) }
}

/// "2 other chats", for the line over a coordinator's box when it has no threads yet.
public func otherChatsLine(_ count: Int) -> String {
    "\(count) other \(count == 1 ? "chat" : "chats")"
}

/// A project's rows with its coordinator first (the rest keep their order).
public func coordinatorFirst(_ rows: [Row]) -> [Row] {
    rows.filter(\.coordinator) + rows.filter { !$0.coordinator }
}

/// What a chat is called at its top, and by what points back to it: a coordinator is its project, so it has the project's name, and
/// any other chat (a thread too) has its own. Nil for a chat with neither.
public func nameOf(_ chat: RemoteChat) -> String? {
    if chat.coordinator == true, chat.lead == nil, let project = clean(chat.project) { return project }
    return clean(chat.title)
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
    return ThreadParent(slot: parent.slot, title: nameOf(parent) ?? "New chat")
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

/// What lies on top of `root` once a notification for `opening` was tapped, or nil when that chat isn't in `root`'s stack (the app
/// opens it in this one's place). The open chat's own notification changes nothing about which chat is open, so its stack is told.
public func stackShowing(_ opening: String?, root: String, chats: [RemoteChat]) -> [String]? {
    let stack = threadStack(open: opening, chats: chats)
    return stack.root == root ? stack.threads : nil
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
/// a thread's ask to run something stays in the thread. Nil when none waits, or `lead` is a thread itself. `only`: just that thread's
/// (the one whose card's Answer was pressed).
public func threadQuestionOf(_ chats: [RemoteChat], waiting: [Waiting], lead: String, only: String? = nil) -> ThreadQuestion? {
    guard let owner = chats.first(where: { $0.slot == lead }), owner.lead == nil else { return nil }
    let mine = Dictionary(chats.filter { $0.lead == lead && $0.slot != lead && (only == nil || $0.slot == only) }.map { ($0.slot, $0) }, uniquingKeysWith: { a, _ in a })
    guard let w = waiting.filter({ $0.toolName == "AskUserQuestion" && mine[$0.slot] != nil }).min(by: { $0.at < $1.at }), let thread = mine[w.slot] else { return nil }
    let title = clean(thread.title) ?? "A thread"
    return ThreadQuestion(slot: w.slot, title: title, prompt: PromptItem(id: w.requestId, toolName: w.toolName, input: w.input, state: .open, by: nil))
}

// MARK: Letting a coordinator answer its threads' approvals

/// The switch "Let it answer its threads' approvals" on a coordinator's Threads sheet: the one-line caption under it (`short`,
/// lit when `warns`), and the full note behind the info button.
public struct ApprovalsSwitch: Equatable, Sendable {
    public let on: Bool
    /// The one line under the switch: what it may allow, or that it does nothing while the chat is on Ask.
    public let short: String
    /// The short line is a warning (the chat is on Ask), shown in the accent colour.
    public let warns: Bool
    public let note: String
}

/// The switch for chat `slot`: nil unless the Mac has it (`macHas`), and the chat is a coordinator (not a thread of another).
/// With it on the note says when it does nothing: the coordinator answers only while its Permissions are Auto.
public func approvalsSwitchOf(_ chats: [RemoteChat], slot: String, macHas: Bool) -> ApprovalsSwitch? {
    guard macHas, let chat = chats.first(where: { $0.slot == slot }), chat.coordinator == true, chat.lead == nil else { return nil }
    let on = chat.answersApprovals == true
    let base = "The coordinator may allow ordinary work in a thread's folder: reading any file there (.env too), editing, committing (signed as your Git settings say), builds, tests and the simulator, while anything else stays yours and it never denies. Builds and tests run the thread's code with this Mac's normal access, and tests may download packages."
    if on, chat.permissions != .auto {
        return ApprovalsSwitch(on: on, short: "Does nothing while this chat is on Ask.", warns: true,
                               note: "\(base) This chat is on Ask, so it answers nothing until you put it on Auto.")
    }
    return ApprovalsSwitch(on: on, short: "Work inside a thread's folder. Only on Auto.", warns: false,
                           note: "\(base) It works only while this chat's Permissions are Auto.")
}
