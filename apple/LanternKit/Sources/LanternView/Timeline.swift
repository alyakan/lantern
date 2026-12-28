import Foundation
import LanternSync

// A chat as the phone draws it: the reducer's items, with each run of steps folded into one row of chips, and each Step by
// step page marked live when it is the one that can still be answered (timeline.ts).

public struct ChipItem: Equatable, Hashable, Sendable {
    public var text: String
    public var bad: Bool
    /// The step's id, to ask what it printed.
    public var id: String

    public init(text: String, bad: Bool, id: String) {
        self.text = text
        self.bad = bad
        self.id = id
    }
}

public struct StepChip: Equatable, Hashable, Sendable, Identifiable {
    public enum Tone: Sendable { case plain, ok, bad }

    public var key: String
    public var label: String
    public var tone: Tone
    /// The files an edit chip stands for: a tap lists their diffs.
    public var files: [String]?
    /// What a grouped chip stands for ("Ran 5 commands"): a tap lists them, one line each.
    public var items: [ChipItem]?
    /// One of its steps is still going.
    public var running: Bool

    public var id: String { key }

    public init(key: String, label: String, tone: Tone, files: [String]? = nil, items: [ChipItem]? = nil, running: Bool = false) {
        self.key = key
        self.label = label
        self.tone = tone
        self.files = files
        self.items = items
        self.running = running
    }
}

/// The tools that change a file (their lines come once the change is made).
private let editTools: Set<String> = ["Edit", "MultiEdit", "Write", "NotebookEdit"]
private let searchTools: Set<String> = ["Grep", "Glob", "WebSearch", "WebFetch"]

func plural(_ n: Int, _ one: String, _ many: String? = nil) -> String {
    "\(n) \(n == 1 ? one : many ?? "\(one)s")"
}

func clip(_ s: String, _ n: Int) -> String {
    s.count > n ? String(s.prefix(n - 1)).replacingOccurrences(of: #"\s+$"#, with: "", options: .regularExpression) + "…" : s
}

/// An MCP tool's server and tool ("mcp__claude_ai_Linear__list_issues": "claude_ai_Linear", "list_issues").
private func mcpParts(_ name: String) -> (server: String, tool: String)? {
    guard name.hasPrefix("mcp__") else { return nil }
    let rest = name.dropFirst(5)
    guard rest.count > 1, let cut = rest.range(of: "__", range: rest.index(after: rest.startIndex) ..< rest.endIndex) else { return nil }
    let tool = rest[cut.upperBound...]
    guard !tool.isEmpty else { return nil }
    return (String(rest[..<cut.lowerBound]), String(tool))
}

/// A tool's name as words: an MCP tool's own name, underscores as spaces.
private func toolWords(_ name: String) -> String {
    if let parts = mcpParts(name) { return parts.tool.replacingOccurrences(of: "_", with: " ") }
    return name.replacingOccurrences(of: "_", with: " ")
}

/// One row of chips for a run of steps.
public func stepChips(_ all: [StepItem]) -> [StepChip] {
    // A step that was turned away (declined, blocked by a permission or a hook, refused by the tool's guard) never ran: it is not
    // counted among what was done, and is told once, calmly, at the end. It is not a failure, so it is never red.
    let turned = all.filter(\.blocked)
    let steps = all.filter { !$0.blocked }
    var chips: [StepChip] = []
    func going(_ of: [StepItem]) -> Bool { of.contains { !$0.done } }

    let reads = steps.filter { $0.name == "Read" }
    if !reads.isEmpty { chips.append(StepChip(key: "read", label: "Read \(plural(reads.count, "file"))", tone: .plain, running: going(reads))) }
    let searches = steps.filter { searchTools.contains($0.name) }
    if !searches.isEmpty {
        let label = searches.allSatisfy { $0.name.hasPrefix("Web") } ? "Looked up \(plural(searches.count, "page"))" : "Searched \(plural(searches.count, "time"))"
        chips.append(StepChip(key: "search", label: label, tone: .plain, running: going(searches)))
    }

    // An edit still going has no lines yet: it is the edits chip already, spinning, not "another tool" that later turns into one.
    let editing = steps.filter { editTools.contains($0.name) && $0.edits.isEmpty && !$0.done }
    let editingIds = Set(editing.map(\.id))
    var paths: [String] = []
    var lines: [String: (added: Int, removed: Int)] = [:]
    for s in steps {
        for e in s.edits {
            if lines[e.path] == nil { paths.append(e.path) }
            let had = lines[e.path] ?? (0, 0)
            lines[e.path] = (had.added + e.added, had.removed + e.removed)
        }
    }
    if !paths.isEmpty {
        let added = lines.values.reduce(0) { $0 + $1.added }
        let removed = lines.values.reduce(0) { $0 + $1.removed }
        chips.append(StepChip(key: "edits", label: "Edited \(plural(paths.count, "file")) +\(added) −\(removed)", tone: .plain, files: paths, running: going(steps.filter { !$0.edits.isEmpty } + editing)))
    } else if !editing.isEmpty {
        chips.append(StepChip(key: "edits", label: "Editing \(plural(editing.count, "file"))", tone: .plain, running: true))
    }

    let tested = steps.compactMap(\.tests)
    if !tested.isEmpty {
        let passed = tested.reduce(0) { $0 + $1.passed }
        let failed = tested.reduce(0) { $0 + $1.failed }
        chips.append(failed > 0 ? StepChip(key: "tests", label: "\(failed) failed, \(passed) passed", tone: .bad) : StepChip(key: "tests", label: "\(plural(passed, "test")) passed", tone: .ok))
    }

    // What is left is grouped by kind, as the desktop's summary line is ("Ran 5 commands, used 2 skills"), each group opening to
    // its steps.
    let rest = steps.filter { $0.tests == nil && $0.edits.isEmpty && !editingIds.contains($0.id) && $0.name != "Read" && !searchTools.contains($0.name) }
    func group(_ key: String, _ label: String, _ of: [StepItem], _ line: (StepItem) -> String) {
        guard !of.isEmpty else { return }
        chips.append(StepChip(key: key, label: label, tone: .plain, items: of.map { ChipItem(text: clip(line($0), 200), bad: $0.isError, id: $0.id) }, running: going(of)))
    }
    func or(_ s: StepItem, _ fallback: String) -> String { s.summary.isEmpty ? fallback : s.summary }
    let commands = rest.filter { $0.name == "Bash" || $0.name == "BashOutput" }
    group("run", "Ran \(plural(commands.count, "command"))", commands) { or($0, "a command") }
    let skills = rest.filter { $0.name == "Skill" }
    group("skill", "Used \(plural(skills.count, "skill"))", skills) { or($0, "a skill") }
    let helpers = rest.filter { $0.name == "Agent" || $0.name == "Task" }
    group("agent", "Ran \(plural(helpers.count, "subagent"))", helpers) { or($0, "a subagent") }
    let advised = rest.filter { $0.name == "advisor" }
    group("advisor", advised.count == 1 ? "Consulted the advisor" : "Consulted the advisor \(advised.count) times", advised) { or($0, "the advisor") }
    var servers: [String] = []
    var byServer: [String: [StepItem]] = [:]
    for s in rest {
        guard let parts = mcpParts(s.name) else { continue }
        if byServer[parts.server] == nil { servers.append(parts.server) }
        byServer[parts.server, default: []].append(s)
    }
    for server in servers {
        let of = byServer[server] ?? []
        var name = server.hasPrefix("claude_ai_") ? String(server.dropFirst(10)) : server
        name = name.replacingOccurrences(of: "_", with: " ")
        name = name.prefix(1).uppercased() + name.dropFirst()
        group("mcp-\(server)", "Used \(name)\(of.count == 1 ? "" : " \(of.count) times")", of) { "\(toolWords($0.name))\($0.summary.isEmpty ? "" : " \($0.summary)")" }
    }
    let grouped = Set((commands + skills + helpers + advised + byServer.values.flatMap { $0 }).map(\.id))
    let other = rest.filter { !grouped.contains($0.id) }
    group("other", "Used \(plural(other.count, "other tool"))", other) { $0.name.isEmpty ? "A step" : "\($0.name)\($0.summary.isEmpty ? "" : " \($0.summary)")" }
    let failed = steps.filter(\.isError)
    if !failed.isEmpty { chips.append(StepChip(key: "failed", label: "\(plural(failed.count, "step")) failed", tone: .bad)) }
    if !turned.isEmpty { chips.append(StepChip(key: "blocked", label: "\(plural(turned.count, "step")) didn't run", tone: .plain)) }
    return chips
}

/// What an Activity sheet filters by: the kinds of thing a run of steps did or said.
public enum ActivityGroup: String, Equatable, Hashable, Sendable, CaseIterable {
    case read, search, edit, run, test, other
}

/// A step as one line of the Activity sheet.
public struct StepEntry: Equatable, Hashable, Sendable {
    public var key: String
    /// The step's id, to ask what it printed.
    public var id: String
    public var group: ActivityGroup
    public var text: String
    public var bad: Bool
    public var running: Bool
    /// The Mac can say what it printed (a command, a skill, a subagent, the advisor, an MCP tool: not "another tool").
    public var outputs: Bool
    /// The files an edit changed: a tap opens their diffs.
    public var files: [String]
    public var added: Int
    public var removed: Int
}

/// One line of the Activity sheet: a step, or something the agent said between steps, in the order they happened.
public enum ActivityEntry: Equatable, Hashable, Sendable, Identifiable {
    case step(StepEntry)
    case note(key: String, text: String)

    public var id: String {
        switch self {
        case let .step(s): s.key
        case let .note(key, _): key
        }
    }
}

public func stepEntry(_ s: StepItem) -> StepEntry {
    let group: ActivityGroup =
        s.tests != nil ? .test
            : !s.edits.isEmpty || editTools.contains(s.name) ? .edit
            : s.name == "Read" ? .read
            : searchTools.contains(s.name) ? .search
            : s.name == "Bash" || s.name == "BashOutput" ? .run
            : .other
    let verb: String = switch group {
    case .read: "Read"
    case .search: "Searched"
    case .edit: s.edits.contains(where: \.created) ? "Created" : "Edited"
    case .run, .test: "Ran"
    case .other: ""
    }
    let what = group == .edit && !s.edits.isEmpty ? s.edits.map { $0.path.split(separator: "/").last.map(String.init) ?? $0.path }.joined(separator: ", ") : s.summary
    let text = group == .other
        ? (s.name.isEmpty ? "A step" : "\(toolWords(s.name))\(s.summary.isEmpty ? "" : " \(s.summary)")")
        : "\(verb) \(what)".trimmingCharacters(in: .whitespaces)
    return StepEntry(
        key: s.id, id: s.id, group: group, text: clip(text, 200),
        bad: s.isError || (s.tests?.failed ?? 0) > 0,
        running: !s.done,
        outputs: group == .run || group == .test || ["Skill", "Agent", "Task", "advisor"].contains(s.name) || mcpParts(s.name) != nil,
        files: s.edits.map(\.path),
        added: s.edits.reduce(0) { $0 + $1.added },
        removed: s.edits.reduce(0) { $0 + $1.removed }
    )
}

public struct ActivityLine: Equatable, Sendable {
    public var text: String
    public var bad: Bool
    public var running: Bool
    /// What failed, at the head of `text` ("1 step failed"), or nothing: only these words are drawn red, so a failure along
    /// the way doesn't turn the whole line red.
    public var failing: String = ""
    /// The rest of `text`, after `failing` and its separator.
    public var rest: String = ""
}

/// A run of steps as the one quiet line that stands for it ("Read 6 files · edited 2 · ran tests"): the three that matter most, in
/// the order they happened (a failure first), and how many are left.
public func activityLine(_ chips: [StepChip]) -> ActivityLine {
    func failing(_ c: StepChip) -> Bool { c.key == "failed" || (c.key == "tests" && c.tone == .bad) }
    let ordered = chips.filter(failing) + chips.filter { !failing($0) }
    func label(_ c: StepChip) -> String {
        let words = c.label.replacingOccurrences(of: #"\s[+−]\d.*$"#, with: "", options: .regularExpression)
        if c.key == "edits" { return words.replacingOccurrences(of: #"\s+files?$"#, with: "", options: .regularExpression) }
        if c.key == "tests", c.tone != .bad { return "Ran tests" }
        return words
    }
    let head = ordered.prefix(3).enumerated().map { i, c in
        let l = label(c)
        return i == 0 ? l : l.prefix(1).lowercased() + l.dropFirst()
    }
    let left = ordered.count - head.count
    let parts = head.isEmpty ? ["Worked"] : head + (left > 0 ? ["\(left) more"] : [])
    let failed = ordered.prefix(3).filter(failing).count
    return ActivityLine(text: parts.joined(separator: " · "), bad: chips.contains { $0.tone == .bad }, running: chips.contains(where: \.running),
                        failing: parts.prefix(failed).joined(separator: " · "), rest: parts.dropFirst(failed).joined(separator: " · "))
}

public struct TestTotal: Equatable, Hashable, Sendable {
    public var passed: Int
    public var failed: Int
    public var skipped: Int
    /// The last run's command.
    public var command: String
}

public struct FileTotal: Equatable, Hashable, Sendable, Identifiable {
    public var path: String
    public var added: Int
    public var removed: Int
    public var created: Bool
    public var id: String { path }
}

/// What a turn did, in numbers: its tests (all its runs added up) and each file it changed, in the order first touched.
public struct TurnResult: Equatable, Hashable, Sendable {
    public var tests: TestTotal?
    public var files: [FileTotal]
}

public func turnResult(_ steps: [StepItem]) -> TurnResult {
    var tests: TestTotal?
    for s in steps {
        guard let t = s.tests else { continue }
        let had = tests ?? TestTotal(passed: 0, failed: 0, skipped: 0, command: "")
        tests = TestTotal(passed: had.passed + t.passed, failed: had.failed + t.failed, skipped: had.skipped + t.skipped, command: s.summary.isEmpty ? had.command : s.summary)
    }
    var files: [FileTotal] = []
    for s in steps {
        for e in s.edits {
            if let i = files.firstIndex(where: { $0.path == e.path }) {
                files[i].added += e.added
                files[i].removed += e.removed
                files[i].created = files[i].created || e.created
            } else {
                files.append(FileTotal(path: e.path, added: e.added, removed: e.removed, created: e.created))
            }
        }
    }
    return TurnResult(tests: tests, files: files)
}

/// What of a turn's work a summary card says (the rest is in the steps above it).
private let summaryChips: Set<String> = ["edits", "run", "tests", "failed"]

public struct Summary: Equatable, Hashable, Sendable {
    public var chips: [StepChip]
    public var durationMs: Int?
    public var result: TurnResult
}

private func isList(_ text: String) -> Bool {
    text.range(of: #"(?m)^\s*(?:[-*•]|\d+[.)])\s"#, options: .regularExpression) != nil
}

/// A turn's closing message is a summary when the turn did real work (three steps, or any edit) and the message says something
/// (a few sentences, or a list): its card carries what the turn did. Nil for an ordinary message, one still streaming, or one a
/// turn didn't end on.
public func summaryOf(_ items: [Item], _ i: Int) -> Summary? {
    guard items.indices.contains(i), case let .assistant(item) = items[i], !item.streaming else { return nil }
    var j = i + 1
    while j < items.count, items[j].kind == .step { j += 1 }
    guard j < items.count, case let .turn(end) = items[j], !end.isError else { return nil }
    var from = i
    while from > 0, items[from - 1].kind != .user, items[from - 1].kind != .turn { from -= 1 }
    let steps = items[from ..< j].compactMap { if case let .step(s) = $0 { s } else { nil } }
    let text = item.text.trimmingCharacters(in: .whitespacesAndNewlines)
    let worked = steps.count >= 3 || steps.contains { !$0.edits.isEmpty }
    let says = text.count >= 160 || isList(text)
    guard worked, says else { return nil }
    return Summary(chips: stepChips(steps).filter { summaryChips.contains($0.key) }, durationMs: end.durationMs, result: turnResult(steps))
}

/// The shortest message said between steps that stays in the conversation (see `important`); the same as the Mac's.
public let keptMessageChars = 280

/// Whether something the agent says between its steps is a message for the user (a finding, a status, what it needs), not a note
/// on what it does next: a long one, or one with a list or a heading.
public func important(_ text: String) -> Bool {
    let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
    return t.count >= keptMessageChars || t.range(of: #"(?m)^\s*([-*+]|\d+[.)]|#{1,6})\s+\S"#, options: .regularExpression) != nil
}

/// The places of the messages folded into the steps around them: a note said after the turn's first step and before its last.
/// Its opening words, its reply (the last message, when none came after the steps), an important message, one with a widget
/// and a Step by step page stay where they were said.
public func foldedNotes(_ items: [Item]) -> Set<Int> {
    var out = Set<Int>()
    var from = 0
    func close(_ to: Int) {
        let steps = (from ..< to).filter { items[$0].kind == .step }
        let said = (from ..< to).filter { items[$0].kind == .assistant }
        if let first = steps.first, let last = steps.last {
            let reply = said.contains { $0 > last } ? -1 : (said.last ?? -1)
            for i in said {
                guard case let .assistant(a) = items[i] else { continue }
                if i > first, i < last, i != reply, !a.streaming, !important(a.text), replySegments(a) == nil, readPage(a.text) == nil, readDeck(a.text) == nil { out.insert(i) }
            }
        }
        from = to
    }
    // A turn ends at its end or (a chat replayed from its transcript has no turn ends) at the next message.
    for (i, item) in items.enumerated() {
        if item.kind == .user { close(i) } else if item.kind == .turn { close(i + 1) }
    }
    close(items.count)
    return out
}

/// What a post-hook made Claude say and do, kept apart from the turn it followed.
private struct HookRun {
    var id: String
    var text: String
    var steps: [StepItem] = []
    var said: [String] = []
    var going = true
}

/// The items with what each post-hook made Claude say and do taken out, and where each hook's row goes: before the item at that
/// place in what is left (the turn's end), or at the end while it is still going.
private func apart(_ items: [Item]) -> (main: [Item], hooks: [Int: HookRun]) {
    var main: [Item] = []
    var hooks: [Int: HookRun] = [:]
    var run: HookRun?
    for item in items {
        switch item {
        case let .hook(h):
            if var r = run {
                r.going = false
                hooks[main.count] = r
            }
            run = HookRun(id: h.id, text: h.text)
            continue
        case let .step(s) where run != nil:
            run?.steps.append(s)
            continue
        case let .assistant(a) where run != nil:
            run?.said.append(a.text)
            continue
        default:
            break
        }
        // The hook is over at its turn's end, or at the next message, sending or not (a history made from claude's transcript has
        // no turn ends, and a message still sending would otherwise fold the answer into the last hook's row).
        if var r = run {
            let ends: Bool = switch item {
            case .turn, .user: true
            default: false
            }
            if ends {
                r.going = false
                hooks[main.count] = r
                run = nil
            }
        }
        main.append(item)
    }
    if let run { hooks[main.count] = run }
    return (main, hooks)
}

/// The last line of what was said that is words: a hook's row says it ("The brain is updated.").
public func lastLine(_ text: String) -> String {
    var fenced = false
    var lines: [String] = []
    for raw in text.split(separator: "\n", omittingEmptySubsequences: false) {
        let l = raw.trimmingCharacters(in: .whitespaces)
        if l.hasPrefix("```") { fenced.toggle() } else if !fenced, !l.isEmpty { lines.append(l) }
    }
    let last = (lines.last ?? "")
        .replacingOccurrences(of: #"^[#>*\-\s]+"#, with: "", options: .regularExpression)
        .replacingOccurrences(of: #"[*`]"#, with: "", options: .regularExpression)
    return clip(last, 120)
}

private let dayMs = 86_400_000
private func date(_ ms: Int) -> Date { Date(timeIntervalSince1970: Double(ms) / 1000) }

private func dayKey(_ ms: Int, _ calendar: Calendar) -> String {
    let c = calendar.dateComponents([.year, .month, .day], from: date(ms))
    return "\(c.year ?? 0)-\(c.month ?? 0)-\(c.day ?? 0)"
}

/// "Today", "Yesterday", "Mon 26 Oct" (and the year, for another year's).
public func dayLabel(_ at: Int, now: Int, calendar: Calendar = .current) -> String {
    if dayKey(at, calendar) == dayKey(now, calendar) { return "Today" }
    if dayKey(at, calendar) == dayKey(now - dayMs, calendar) { return "Yesterday" }
    let f = DateFormatter()
    f.locale = Locale(identifier: "en_GB")
    f.calendar = calendar
    f.timeZone = calendar.timeZone
    let sameYear = calendar.component(.year, from: date(at)) == calendar.component(.year, from: date(now))
    f.dateFormat = sameYear ? "EEE d MMM" : "EEE d MMM yyyy"
    return f.string(from: date(at))
}

/// How long a turn took, as a row of steps ends with it: "42 s", "1 min 12 s".
public func tookOf(_ durationMs: Int?) -> String? {
    guard let ms = durationMs, ms > 0 else { return nil }
    let s = Int((Double(ms) / 1000).rounded())
    return s < 60 ? "\(s) s" : "\(s / 60) min \(s % 60) s"
}

/// The files each turn edited, by the place in `items` of each of its items.
private func filesByItem(_ items: [Item]) -> [[String]] {
    var out = Array(repeating: [String](), count: items.count)
    var from = 0
    func close(_ to: Int) {
        var files: [String] = []
        for k in from ..< to {
            if case let .step(s) = items[k] { for e in s.edits where !files.contains(e.path) { files.append(e.path) } }
        }
        for k in from ..< to { out[k] = files }
        from = to
    }
    for (i, item) in items.enumerated() where item.kind == .user && i > from { close(i) }
    close(items.count)
    return out
}

public struct PageRow: Equatable, Sendable {
    /// When the turn's last reply finished, when this is the row that says it.
    public var ended: Int? = nil
    public var item: AssistantItem
    public var page: Page
    /// The page that can still be answered.
    public var live: Bool
    public var files: [String]
}

/// A Cards deck in the chat: the deck, and what the chat says of it since (its marks once sent, questions about its cards).
public struct DeckRow: Equatable, Sendable, Identifiable {
    /// When the turn's last reply finished, when this is the row that says it.
    public var ended: Int? = nil
    public var item: AssistantItem
    public var state: DeckState
    public var files: [String]

    public var id: String { item.id }
}

public struct SummaryRow: Equatable, Sendable {
    /// When the turn's last reply finished, when this is the row that says it.
    public var ended: Int? = nil
    public var item: AssistantItem
    public var chips: [StepChip]
    public var durationMs: Int?
    public var files: [String]
    /// What the turn did, in numbers: its pill and the sheet it opens.
    public var result: TurnResult
}

public struct StepsRow: Equatable, Sendable {
    /// When the turn's last reply finished, when this is the row that says it.
    public var ended: Int? = nil
    public var key: String
    public var chips: [StepChip]
    /// What it did and said, in the order it happened: what the Activity sheet lists.
    public var entries: [ActivityEntry]
    /// How long the turn took, when it ended and this is its last row of steps ("42 s").
    public var took: String?
    /// What the agent said between these steps, folded into them.
    public var notes: [String]
    /// The files its turn edited: a path in the notes that names one opens its diff.
    public var files: [String]
}

public struct HookRow: Equatable, Sendable {
    public var key: String
    public var text: String
    public var said: String
    public var chips: [StepChip]
    public var going: Bool
}

/// How much of a time has to be said where no day row says its day.
public enum StampAge: Equatable, Sendable { case today, week, year, older }

public func stampAge(_ at: Int, now: Int, calendar: Calendar = .current) -> StampAge {
    let then = Date(timeIntervalSince1970: Double(at) / 1000), today = Date(timeIntervalSince1970: Double(now) / 1000)
    let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: then), to: calendar.startOfDay(for: today)).day ?? 0
    if days <= 0 { return .today }
    if days < 7 { return .week }
    return calendar.component(.year, from: then) == calendar.component(.year, from: today) ? .year : .older
}

public enum RowKind: String, Sendable {
    case user, assistant, update, page, deck, summary, steps, prompt, desktop, turn, shell, compact, day, hook, report, started, note
}

/// One row of a chat as the phone draws it.
public enum TimelineRow: Equatable, Sendable, Identifiable {
    case user(UserItem)
    /// The files its turn edited: a path in the words that names one opens its diff.
    case assistant(AssistantItem, files: [String], ended: Int? = nil)
    /// A coordinator's update: Claude's own card for it, over the words.
    case update(UpdateRow)
    case page(PageRow)
    case deck(DeckRow)
    case summary(SummaryRow)
    case steps(StepsRow)
    case prompt(PromptItem)
    case desktop(DesktopItem)
    case turn(TurnItem, ended: Int? = nil)
    case shell(ShellItem)
    /// Where the conversation was compacted (or is being, while it runs).
    case compact(CompactItem)
    /// Where a new day starts: "Today", "Yesterday", "Mon 26 Oct".
    case day(key: String, label: String)
    /// What the user's post-hook made Claude say and do, folded.
    case hook(HookRow)
    /// A thread finished its turn: its report, as a card.
    case report(ReportRow)
    /// A thread this chat started, as a card that opens it.
    case started(StartedRow)
    /// Something else Lantern told the chat about its threads, as a quiet line.
    case note(key: String, text: String)

    public var id: String {
        switch self {
        case let .user(u): "u-\(u.id)"
        case let .assistant(a, _, _): "a-\(a.id)"
        case let .update(u): "a-\(u.item.id)"
        case let .page(p): "a-\(p.item.id)"
        case let .deck(d): "a-\(d.item.id)"
        case let .summary(s): "a-\(s.item.id)"
        case let .steps(s): s.key
        case let .prompt(p): "p-\(p.id)"
        case let .desktop(d): "d-\(d.id)"
        case let .turn(t, _): "t-\(t.id)"
        case let .shell(s): "sh-\(s.id)"
        case let .compact(c): "c-\(c.id)"
        case let .day(key, _): key
        case let .hook(h): h.key
        case let .report(r): r.key
        case let .started(s): s.key
        case let .note(key, _): key
        }
    }

    /// This row saying when its turn's last reply finished (a row that can't say it is left as it is).
    fileprivate func ended(_ at: Int) -> TimelineRow {
        switch self {
        case let .assistant(a, files, _): return .assistant(a, files: files, ended: at)
        case let .turn(t, _): return .turn(t, ended: at)
        case var .summary(s):
            s.ended = at
            return .summary(s)
        case var .steps(s):
            s.ended = at
            return .steps(s)
        case var .update(u):
            u.ended = at
            return .update(u)
        case var .page(p):
            p.ended = at
            return .page(p)
        case var .deck(d):
            d.ended = at
            return .deck(d)
        default: return self
        }
    }

    public var kind: RowKind {
        switch self {
        case .user: .user
        case .assistant: .assistant
        case .update: .update
        case .page: .page
        case .deck: .deck
        case .summary: .summary
        case .steps: .steps
        case .prompt: .prompt
        case .desktop: .desktop
        case .turn: .turn
        case .shell: .shell
        case .compact: .compact
        case .day: .day
        case .hook: .hook
        case .report: .report
        case .started: .started
        case .note: .note
        }
    }
}

/// `threads`: the names of a coordinator's threads, whose updates are drawn as cards; nil for any other chat.
public func timeline(_ all: [Item], now: Int = Int(Date().timeIntervalSince1970 * 1000), working: Bool = false, threads: [String]? = nil, calendar: Calendar = .current) -> [TimelineRow] {
    let (items, hooks) = apart(all)
    let files = filesByItem(items)
    let folded = foldedNotes(items)
    var rows: [TimelineRow] = []
    var run: [StepItem] = []
    var notes: [String] = []
    var entries: [ActivityEntry] = []
    var noteFiles: [String] = []
    // Where the current turn's rows start (after its user row), the last day said and the last message's time.
    var turnStart = 0
    var lastDay: String?
    // The turn being read, for when it finished: where its rows start, its last whole reply, what came after that (work, or a
    // post-hook's), and whether a later reply never finished.
    var segment = 0
    var lastSaid: AssistantItem?
    var workedOn = false
    var hooked = false
    var cut = false
    let lastEnd = items.lastIndex { $0.kind == .turn } ?? -1

    // A turn that is over says when its last reply finished, once: where it says how long it took, else by the reply. A line
    // that sums the turn up says it only when nothing came after those words, or it would read as when the turn ended. When
    // something did, that line says when the turn itself ended, if `ended` tells.
    func dateTurn(ended: Int? = nil) {
        defer { (segment, lastSaid, workedOn, hooked, cut) = (rows.count, nil, false, false, false) }
        let own = segment ..< rows.count
        func last(_ match: (TimelineRow) -> Bool) -> Int? { own.last { match(rows[$0]) } }
        func line() -> Int? {
            last { $0.kind == .turn }
                ?? last { $0.kind == .summary || $0.kind == .update }
                ?? last { if case let .steps(s) = $0 { s.took != nil } else { false } }
        }
        if workedOn || cut, !hooked, let ended, let holder = line() {
            rows[holder] = rows[holder].ended(ended)
            return
        }
        guard !cut, let said = lastSaid, let at = said.at else { return }
        let words = last { $0.id == "a-\(said.id)" }
        let holder: Int? = if workedOn {
            // The words' own row, unless that is the card that says how long the turn took.
            words.flatMap { rows[$0].kind == .summary ? nil : $0 }
        } else if hooked {
            words
        } else {
            line() ?? words
        }
        if let holder { rows[holder] = rows[holder].ended(at) }
    }

    func endRun() {
        // Notes with no steps yet (a prompt came between) wait for the steps after them.
        guard let first = run.first else { return }
        rows.append(.steps(StepsRow(key: "steps-\(first.id)", chips: stepChips(run), entries: entries, took: nil, notes: notes, files: noteFiles)))
        run = []
        notes = []
        entries = []
        noteFiles = []
    }
    func hookAt(_ i: Int) {
        guard let h = hooks[i] else { return }
        endRun()
        // Still going only while the chat works: a replayed chat's last hook has no end, and is long over.
        rows.append(.hook(HookRow(key: "hk-\(h.id)", text: h.text, said: h.said.joined(separator: "\n\n"), chips: stepChips(h.steps), going: h.going && working)))
    }

    for (i, item) in items.enumerated() {
        hookAt(i)
        if hooks[i] != nil, lastSaid != nil { hooked = true }
        if case let .assistant(a) = item {
            if a.streaming { cut = true } else { (lastSaid, workedOn, hooked, cut) = (a, false, false, false) }
        }
        if case .step = item { workedOn = true }
        // A thread it started is a card of its own, once the start has worked.
        if case let .step(s) = item, s.name == startThreadTool, s.done, !s.isError, !s.summary.isEmpty {
            endRun()
            rows.append(.started(StartedRow(key: "st-\(s.id)", name: s.summary)))
            continue
        }
        if case let .step(s) = item {
            entries.append(.step(stepEntry(s)))
            run.append(s)
            continue
        }
        // A note between steps goes with them, and the steps on either side of it stay one row.
        if case let .assistant(a) = item, folded.contains(i) {
            noteFiles = files[i]
            entries.append(.note(key: "n-\(a.id)", text: a.text))
            notes.append(a.text)
            continue
        }
        endRun()
        switch item {
        case let .user(u):
            // The turn before is over, unless this was sent into one that still works.
            if working, workedOn, i > lastEnd { (segment, lastSaid, workedOn, hooked, cut) = (rows.count, nil, false, false, false) } else { dateTurn() }
            if let at = u.at {
                let day = dayKey(at, calendar)
                if day != lastDay, lastDay != nil || day != dayKey(now, calendar) {
                    rows.append(.day(key: "day-\(day)", label: dayLabel(at, now: now, calendar: calendar)))
                }
                lastDay = day
            }
            // Lantern's notes about threads: a report card for each one that finished, a line for the rest, then what the user wrote.
            if let split = threadNotes(u.text) {
                for (n, note) in split.notes.enumerated() {
                    switch note {
                    case let .report(name, message, error): rows.append(.report(ReportRow(key: "r-\(u.id)-\(n)", name: name, message: message, error: error, at: u.at)))
                    case let .line(text): rows.append(.note(key: "nt-\(u.id)-\(n)", text: text))
                    }
                }
                if let rest = split.rest {
                    var mine = u
                    mine.text = rest
                    rows.append(.user(mine))
                }
            } else {
                rows.append(.user(u))
            }
            turnStart = rows.count
        case let .assistant(a):
            // A deck shows as it streams: its cards arrive one by one.
            if let deck = readDeck(a.text) {
                rows.append(.deck(DeckRow(item: a, state: deckState(items, i, deck), files: files[i])))
            } else if !a.streaming, let page = readPage(a.text) {
                rows.append(.page(PageRow(item: a, page: page, live: livePage(items, i), files: files[i])))
            } else if let threads, let update = updateOf(a, threads: threads, files: files[i]) {
                rows.append(.update(update))
            } else if let s = summaryOf(items, i) {
                rows.append(.summary(SummaryRow(item: a, chips: s.chips, durationMs: s.durationMs, files: files[i], result: s.result)))
            } else {
                rows.append(.assistant(a, files: files[i]))
            }
        case let .prompt(p):
            rows.append(.prompt(p))
        case let .desktop(d):
            rows.append(.desktop(d))
        case let .turn(t):
            // A turn that ended well says how long it took where its work already is: the summary card has it, or the last row of
            // steps ends with it. Only a turn with neither keeps a line of its own; an error's does, and so does a stop's.
            var lined = true
            if !t.isError, !t.stopped {
                let own = rows.indices.filter { $0 >= turnStart && rows[$0].kind != .hook }
                if own.contains(where: { rows[$0].kind == .summary || rows[$0].kind == .update }) {
                    lined = false
                } else if let last = own.last(where: { rows[$0].kind == .steps }), case var .steps(s) = rows[last] {
                    s.took = tookOf(t.durationMs)
                    rows[last] = .steps(s)
                    lined = false
                }
            }
            if lined { rows.append(.turn(t)) }
            dateTurn(ended: t.at)
        case let .shell(s):
            rows.append(.shell(s))
        case let .compact(c):
            rows.append(.compact(c))
        case .step, .hook:
            break
        }
    }
    endRun()
    hookAt(items.count)
    if hooks[items.count] != nil, lastSaid != nil { hooked = true }
    if !working { dateTurn() }
    return rows
}

public struct TurnLine: Equatable, Sendable {
    public var text: String
    public var bad: Bool
}

/// A turn's end in a few words: "Finished in 3 s", "Finished in 1 min 12 s", or what went wrong.
public func turnLine(_ t: TurnItem) -> TurnLine {
    // The person's own Stop: what the interrupt left (an "interrupted" error result) says the stop, not a failure.
    if t.stopped { return TurnLine(text: "Stopped", bad: false) }
    if t.isError { return TurnLine(text: t.result.map { "Stopped with an error: \(clip($0, 80))" } ?? "Stopped with an error", bad: true) }
    guard let ms = t.durationMs, ms > 0 else { return TurnLine(text: "Finished", bad: false) }
    let s = Int((Double(ms) / 1000).rounded())
    return TurnLine(text: s < 60 ? "Finished in \(s) s" : "Finished in \(s / 60) min \(s % 60) s", bad: false)
}
