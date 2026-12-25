import Foundation
import LanternProtocol

// Your work on the Work tab: the items the Mac's window works out (git, GitHub and Linear are asked there), grouped and drawn
// here. The same rules as the Mac and the React Native app had (mobile/src/view/work.ts); nothing here decides what a step is.

/// An item's state, by its colour.
public enum WorkTone: String, Sendable, CaseIterable {
    case bad, wait, you, move, local, todo, ready, done

    /// The state in words, as an item's track says it to VoiceOver.
    public var word: String {
        switch self {
        case .bad: "blocked"
        case .you: "your call"
        case .move: "needs moving"
        case .wait: "waiting"
        case .local: "local only"
        case .todo: "not started"
        case .ready: "ready"
        case .done: "done"
        }
    }
}

/// The item's state, or the quietest one for a state this app doesn't know (a newer Mac's).
public func workTone(_ item: RemoteWorkItem) -> WorkTone {
    WorkTone(rawValue: item.tone) ?? .wait
}

/// A node of an item's path: behind it, where it is, ahead, or (an issue node of work with no Linear issue) skipped.
public struct WorkPathNode: Equatable, Sendable {
    public enum State: String, Sendable { case past, now, ahead, skip }
    public let stage: String
    public let label: String
    public let state: State
}

private let stages: [(stage: String, label: String)] = [
    ("issue", "Issue"), ("local", "Local"), ("pr", "PR"), ("checks", "Checks"), ("review", "Review"), ("merge", "Merge"), ("release", "Release"),
]

/// Its path, a node a stage, starting at the issue when Linear is connected. Work with no issue in Linear has that node skipped.
public func workPath(_ item: RemoteWorkItem, issues: Bool) -> [WorkPathNode] {
    let shown = issues ? stages : stages.filter { $0.stage != "issue" }
    let at = shown.firstIndex { $0.stage == item.stage } ?? 0
    let done = workTone(item) == .done
    return shown.enumerated().map { i, s in
        let state: WorkPathNode.State = s.stage == "issue" && i < at && item.issue == nil ? .skip
            : i < at || (done && i == at) ? .past : i == at ? .now : .ahead
        return WorkPathNode(stage: s.stage, label: s.label, state: state)
    }
}

/// The line under an item: the Mac's, with a time in it (`{ago}`) filled in from when it happened.
public func workMeta(_ item: RemoteWorkItem, now: Int) -> String {
    guard item.meta.contains("{ago}") else { return item.meta }
    let time = item.at.map { at in
        let a = ago(at, now: now)
        return a == "now" ? "just now" : "\(a) ago"
    } ?? "a while ago"
    return item.meta.replacingOccurrences(of: "{ago}", with: time)
}

/// An item's line without a part the heading above it already says, nor its project when a chip beside it says that (`chip`).
public func metaUnder(_ item: RemoteWorkItem, now: Int, heading: String?, chip: Bool = false) -> String {
    let meta = workMeta(item, now: now)
    if heading == nil, !chip { return meta }
    return meta.components(separatedBy: " · ").filter { $0 != heading && !(chip && $0 == item.repo) }.joined(separator: " · ")
}

/// A stack's place in words: "stack 2 of 3 · on #410".
public func stackWord(_ s: RemoteWorkStack) -> String {
    "stack \(s.pos) of \(s.of)" + (s.on.map { " · on #\($0)" } ?? "")
}

/// A row's quiet line: what `metaUnder` says, and its place in a stack.
public func lineUnder(_ item: RemoteWorkItem, now: Int, heading: String?, chip: Bool = false) -> String {
    [metaUnder(item, now: now, heading: heading, chip: chip), item.stack.map(stackWord) ?? ""].filter { !$0.isEmpty }.joined(separator: " · ")
}

/// A link this phone opens: https on GitHub or Linear, a plain URL with nothing else in it. The Mac checked it too.
public func safeLink(_ url: String?) -> Bool {
    guard let url, url.count <= 300 else { return false }
    let rest: Substring? = url.hasPrefix("https://github.com/") ? url.dropFirst(19) : url.hasPrefix("https://linear.app/") ? url.dropFirst(19) : nil
    guard let rest, !rest.isEmpty else { return false }
    return !url.unicodeScalars.contains { s in
        s.properties.isWhitespace || s == "\\" || s == "@" || s.value < 0x20 || s.value == 0x7F
    }
}

/// An item's pages: its pull request on GitHub and its issue on Linear, each only when it is one this phone opens.
public struct WorkLinks: Equatable, Sendable {
    public let github: String?
    public let linear: String?
    public init(github: String?, linear: String?) {
        self.github = github
        self.linear = linear
    }
}

public func workLinks(_ item: RemoteWorkItem) -> WorkLinks {
    let url = safeLink(item.url) ? item.url : nil
    let github = url.flatMap { $0.hasPrefix("https://github.com/") ? $0 : nil }
    let linear = safeLink(item.issueUrl) ? item.issueUrl : url.flatMap { $0.hasPrefix("https://linear.app/") ? $0 : nil }
    return WorkLinks(github: github, linear: linear)
}

/// What to do next: yours to decide first, then what is blocked, then tickets to move, then branches to push, then issues to start.
public func nextSteps(_ items: [RemoteWorkItem]) -> [RemoteWorkItem] {
    let order: [WorkTone] = [.you, .bad, .move, .local, .todo, .wait, .ready, .done]
    return items.filter { $0.next != nil }.enumerated()
        .sorted { (order.firstIndex(of: workTone($0.element)) ?? 0, $0.offset) < (order.firstIndex(of: workTone($1.element)) ?? 0, $1.offset) }
        .map(\.element)
}

/// The rows of where things stand (the Mac lists them in order; a release step has no row of its own).
public func standing(_ items: [RemoteWorkItem]) -> [RemoteWorkItem] {
    items.filter { !$0.stepOnly }
}

/// The items of one project, in the order given.
public struct WorkGroup: Equatable, Sendable {
    public let key: String
    public let items: [RemoteWorkItem]
}

/// Groups items by project, the group of the first item first.
public func groupByProject(_ items: [RemoteWorkItem]) -> [WorkGroup] {
    var order: [String] = []
    var of: [String: [RemoteWorkItem]] = [:]
    for i in items {
        if of[i.repo] == nil { order.append(i.repo) }
        of[i.repo, default: []].append(i)
    }
    return order.map { WorkGroup(key: $0, items: of[$0] ?? []) }
}

/// Where an item is listed: what needs you, what is moving, what isn't started, and what shipped.
public enum WorkBucket: Sendable {
    case attn, moving, start, shipped
}

/// Which list an item is under. A state this app doesn't know (a newer Mac's) counts as moving, like `workTone`.
public func workBucket(_ item: RemoteWorkItem) -> WorkBucket {
    // Merged and waiting for a release, or done, is shipped whatever tone an older Mac gave it.
    if item.fold == "ready" || item.fold == "done" { return .shipped }
    switch workTone(item) {
    case .bad, .you, .move: return .attn
    case .todo: return .start
    case .ready, .done: return .shipped
    case .wait, .local: return .moving
    }
}

/// What needs you, the most pressing first: your call, then blocked, then a ticket to move.
public func askOf(_ items: [RemoteWorkItem]) -> [RemoteWorkItem] {
    let order: [WorkTone] = [.you, .bad, .move]
    return items.filter { workBucket($0) == .attn }.enumerated()
        .sorted { (order.firstIndex(of: workTone($0.element)) ?? 0, $0.offset) < (order.firstIndex(of: workTone($1.element)) ?? 0, $1.offset) }
        .map(\.element)
}

/// An entry of a Work section: one piece of work, or a stack of pull requests kept together in stack order.
public enum WorkEntry: Equatable, Sendable, Identifiable {
    case item(RemoteWorkItem)
    case stack(key: String, items: [RemoteWorkItem])

    public var id: String {
        switch self {
        case let .item(i): i.key
        case let .stack(key, _): key
        }
    }
}

/// The open sections (Your move, then Waiting) with their stacks kept together: a stack with two or more of its pull requests
/// still open is one entry, bottom first, in the first section that holds any of them (so a stack with one step waiting on you
/// is all under Your move). A stack with one open pull request left is a row like any other.
public func stackSections(_ sections: [[RemoteWorkItem]]) -> [[WorkEntry]] {
    func keyOf(_ i: RemoteWorkItem) -> String? { i.stack.map { "\(i.repo)#\($0.id)" } }
    var members: [String: [RemoteWorkItem]] = [:]
    for i in sections.joined() { if let k = keyOf(i) { members[k, default: []].append(i) } }
    var placed = Set<String>()
    return sections.map { section in
        section.compactMap { item -> WorkEntry? in
            guard let k = keyOf(item), let all = members[k], all.count >= 2 else { return .item(item) }
            guard placed.insert(k).inserted else { return nil }
            return .stack(key: k, items: all.sorted { ($0.stack?.pos ?? 0) < ($1.stack?.pos ?? 0) })
        }
    }
}

/// The pull request a stack's one row is led by: the first that needs you, else the first that is yours to do, else the first
/// with a step, else the bottom of the stack.
public func stackLead(_ items: [RemoteWorkItem]) -> RemoteWorkItem {
    items.first { workBucket($0) == .attn } ?? items.first { $0.next?.yours == true } ?? items.first { $0.next != nil } ?? items[0]
}

/// A step's button on a row, in one word: "Fix failing checks" is "Fix", "Merge…" is "Merge" (the whole words stay in its
/// label and on its details' button).
public func shortStep(_ button: String) -> String {
    var b = button
    if b.hasSuffix("…") { b.removeLast() }
    return b.split(whereSeparator: \.isWhitespace).first.map(String.init) ?? button
}

/// Whether a piece of work says what is typed: its name, its number, its issue, its feature, its repo, its state or its branch.
public func workSays(_ i: RemoteWorkItem, _ typed: String) -> Bool {
    let q = typed.trimmingCharacters(in: .whitespaces).lowercased()
    let fields = [i.number.map { "#\($0)" } ?? "", i.title, i.issue ?? "", i.feature ?? "", i.repo, i.word, i.branch ?? ""]
    return fields.contains { $0.lowercased().contains(q) }
}

/// What became of a step the Mac was asked to do: where it went, and that one that is yours asks before anything happens.
public func stepOutcome(_ r: RemoteWorkStep, yours: Bool) -> String {
    let where_ = r.kind == "started" ? "Started a chat in \(r.to)" : "Sent to “\(r.to)”"
    return yours ? "\(where_). It asks you before anything happens." : where_
}

/// A project's chip over the page, with how much is open in it.
public struct WorkProject: Equatable, Sendable {
    public let name: String
    public let open: Int
    public init(name: String, open: Int) {
        self.name = name
        self.open = open
    }
}

/// What one project has merged and waiting for a release, with the release step its line's button asks for.
public struct WorkReady: Equatable, Sendable {
    public let repo: String
    public let items: [RemoteWorkItem]
    public let release: RemoteWorkItem?
}

/// The Work page as the phone draws it: the projects as chips, what is your move, what waits, what is ready to ship, and what
/// shipped (folded), with a line on where things stand.
public struct WorkBoard: Equatable, Sendable {
    /// The chips, when there are two projects or more.
    public let projects: [WorkProject]
    /// The project shown, while it still has work.
    public let only: String?
    public let yourMove: [WorkEntry]
    public let waiting: [WorkEntry]
    public let ready: [WorkReady]
    public let done: [RemoteWorkItem]
    /// How many things need you, in every project.
    public let needing: Int
    public let stands: String
}

/// The piece an iPad shows beside its Work list: the one picked while it is still listed, else the first on the page.
public func workShown(_ board: WorkBoard, picked: String?) -> String? {
    let entries = board.yourMove + board.waiting
    let first = entries.first.map { entry in
        switch entry {
        case let .item(item): item.key
        case let .stack(_, items): stackLead(items).key
        }
    }
    let listed = entries.flatMap { entry in
        switch entry {
        case let .item(item): [item.key]
        case let .stack(_, items): items.map(\.key)
        }
    } + (board.ready.flatMap(\.items) + board.done).map(\.key)
    if let picked, listed.contains(picked) { return picked }
    return first ?? listed.first
}

public func workBoard(_ work: RemoteWork, only chosen: String?) -> WorkBoard {
    let items = work.items
    let listed = standing(items)
    let groups = groupByProject(listed)
    let only = chosen.flatMap { c in listed.contains { $0.repo == c } ? c : nil }
    let inView = only.map { o in listed.filter { $0.repo == o } } ?? listed
    let sections = stackSections([askOf(inView), inView.filter { [.moving, .start].contains(workBucket($0)) }])
    let shipped = inView.filter { workBucket($0) == .shipped }
    let ready = shipped.filter { $0.fold == "ready" || workTone($0) == .ready }
    var repos: [String] = []
    for i in ready where !repos.contains(i.repo) { repos.append(i.repo) }
    let needing = listed.filter { workBucket($0) == .attn }.count
    let stands = !work.looked ? "Your Mac hasn't looked yet: open a project on it to see its work."
        : items.isEmpty ? "Nothing open: no pull requests of yours, nothing waiting to be released, no branches left unpushed\(work.issues ? ", no issues to start" : "")."
        : needing == 0 ? "Nothing needs you right now."
        : needing == 1 ? "1 thing needs you." : "\(needing) things need you."
    return WorkBoard(
        projects: groups.count > 1 ? groups.map { g in WorkProject(name: g.key, open: g.items.filter { workBucket($0) != .shipped }.count) } : [],
        only: only,
        yourMove: sections[0],
        waiting: sections[1],
        ready: repos.map { repo in
            WorkReady(repo: repo, items: ready.filter { $0.repo == repo }, release: items.first { $0.stepOnly && $0.repo == repo && $0.next != nil })
        },
        done: shipped.filter { s in !ready.contains { $0.key == s.key } },
        needing: needing,
        stands: stands
    )
}
