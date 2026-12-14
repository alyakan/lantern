import Foundation
import LanternProtocol
import LanternSync

// What the Home screen says: what waits on you, and each chat's row.

/// A relative time in a few words: "now", "4 min", "2 h", "3 days".
public func ago(_ at: Int, now: Int) -> String {
    let s = max(0, Int((Double(now - at) / 1000).rounded()))
    if s < 45 { return "now" }
    let min = Int((Double(s) / 60).rounded())
    if min < 60 { return "\(min) min" }
    let h = Int((Double(min) / 60).rounded())
    if h < 24 { return "\(h) h" }
    let d = Int((Double(h) / 24).rounded())
    return d == 1 ? "1 day" : "\(d) days"
}

/// A time in the fewest letters, as a row's right side says how long a chat has worked: "4 min" is "4m", "2 h" "2h", "3 days" "3d".
public func short(_ time: String) -> String {
    let parts = time.split(separator: " ")
    guard parts.count == 2, Int(parts[0]) != nil else { return time }
    switch parts[1] {
    case "min": return "\(parts[0])m"
    case "h": return "\(parts[0])h"
    case "day", "days": return "\(parts[0])d"
    default: return time
    }
}

/// When a chat finished, as its row says it: "done 15:21" today, "done Tue" this week, "done 3 Nov" before that.
/// When a chat or project last moved, as a list's right edge says it ("10:53", "Tue", "4 Dec"); nil when the Mac doesn't know
/// (it sends 0 for a chat asleep since it started).
public func shortWhen(_ at: Int, now: Int, calendar: Calendar = .current) -> String? {
    at > 0 ? String(doneWhen(at, now: now, calendar: calendar).dropFirst(5)) : nil
}

public func doneWhen(_ at: Int, now: Int, calendar: Calendar = .current) -> String {
    let d = Date(timeIntervalSince1970: Double(at) / 1000)
    let today = Date(timeIntervalSince1970: Double(now) / 1000)
    let f = DateFormatter()
    f.locale = Locale(identifier: "en_GB")
    f.calendar = calendar
    f.timeZone = calendar.timeZone
    if calendar.isDate(d, inSameDayAs: today) {
        f.dateFormat = "HH:mm"
    } else if now - at < 6 * 86_400_000 {
        f.dateFormat = "EEE"
    } else {
        f.dateFormat = "d MMM"
    }
    return "done \(f.string(from: d))"
}

/// A prompt that waits on you, with what it says and the chat it is in.
public struct Card: Equatable, Sendable {
    public var waiting: Waiting
    public var view: PromptView
    /// "Release 0.1.53, in lantern"
    public var from: String
    public var chat: RemoteChat?
    /// For a thread, the name of the chat that started it (while that chat is open).
    public var thread: String? = nil
}

/// The stack, oldest first: each waiting prompt with what it says and the chat it is in.
public func cards(_ waiting: [Waiting], chats: [RemoteChat]) -> [Card] {
    waiting.sorted { $0.at < $1.at }.map { w in
        let chat = chats.first { $0.slot == w.slot }
        let title = w.chatTitle ?? chat?.title ?? "A chat"
        let from = chat?.project.map { "\(title), in \($0)" } ?? title
        return Card(waiting: w, view: promptView(w.toolName, w.input), from: from, chat: chat, thread: threadParentOf(chats, slot: w.slot)?.title)
    }
}

/// What waits, in a line of counts by kind and project, as the Needs you card says it: "1 approval in lantern · 1 question in
/// fuelfox". A plan and a question are named; everything else asks to be allowed, so it is an approval. The oldest's first.
public func needsSummary(_ list: [Card]) -> String {
    var order: [String] = []
    var parts: [String: (kind: String, project: String, n: Int)] = [:]
    for c in list {
        let kind = c.view.tag == "A question" ? "question" : c.view.tag == "A plan" ? "plan" : "approval"
        let project = [c.chat?.project, c.waiting.chatTitle].compactMap { $0 }.first { !$0.isEmpty } ?? "a chat"
        let key = "\(kind)\n\(project)"
        if parts[key] == nil { order.append(key) }
        parts[key] = (kind, project, (parts[key]?.n ?? 0) + 1)
    }
    return order.compactMap { parts[$0] }.map { "\($0.n) \($0.kind)\($0.n == 1 ? "" : "s") in \($0.project)" }.joined(separator: " · ")
}

/// A colour the Mac sent for a project, if it is a plain "#rrggbb": what the phone shows is only ever that or nothing.
public func projectColorOf(_ color: String?) -> String? {
    guard let color, color.count == 7, color.hasPrefix("#"), color.dropFirst().allSatisfy(\.isHexDigit) else { return nil }
    return color
}

/// A project's colour as a quiet fill behind its name, and the colour for its words.
public struct Tint: Equatable, Sendable {
    public var bg: String
    public var fg: String
    public init(bg: String, fg: String) {
        self.bg = bg
        self.fg = fg
    }
}

/// A project's colour as a quiet fill behind its name (the colour at about 15%), and the colour itself for the words; the plain
/// ones for a project the Mac gave no colour. A light colour's words are darkened on the light page, a very dark one's lightened
/// on the night one (which page it is shows in the plain tint's words, light on the night).
public func projectTint(_ color: String?, plain: Tint = Tint(bg: "#dce2e8", fg: "#566272")) -> Tint {
    guard let color else { return plain }
    let night = luminance(plain.fg) > 0.3
    let l = luminance(color)
    let fg = !night && l > 0.45 ? mix(color, "#000000", 0.45) : night && l < 0.08 ? mix(color, "#ffffff", 0.45) : color
    return Tint(bg: "\(color)26", fg: fg)
}

private func channels(_ hex: String) -> [Double]? {
    guard projectColorOf(hex) != nil else { return nil }
    let digits = Array(hex.dropFirst())
    return stride(from: 0, to: 6, by: 2).map { Double(Int(String(digits[$0 ..< $0 + 2]), radix: 16) ?? 0) }
}

/// How light a colour looks (0 black to 1 white), as WCAG reckons it; a colour that isn't "#rrggbb" counts as middling.
public func luminance(_ hex: String) -> Double {
    guard let ch = channels(hex) else { return 0.2 }
    let lin = ch.map { v -> Double in
        let c = v / 255
        return c <= 0.03928 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4)
    }
    return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]
}

/// `hex` moved `by` (0 to 1) of the way to `to`.
func mix(_ hex: String, _ to: String, _ by: Double) -> String {
    guard let a = channels(hex), let b = channels(to) else { return hex }
    return "#" + zip(a, b).map { String(format: "%02x", Int(($0 + ($1 - $0) * by).rounded())) }.joined()
}

/// A chat in threads: a thread (`agent`), or the chat that started threads (`lead`). The Mac's own names for them are older.
public enum TeamKind: Sendable, Equatable {
    case agent, lead
}

/// Whether `chat` is a thread, a chat with threads among `chats`, or neither. A Mac with threads says Chat for the chat that
/// started them, so having threads is what makes it their lead; an older Mac's Team counts too.
public func teamKindOf(_ chat: RemoteChat?, in chats: [RemoteChat]) -> TeamKind? {
    guard let chat else { return nil }
    if chat.lead != nil { return .agent }
    if chat.workflow == .team { return .lead }
    return chats.contains { $0.lead == chat.slot && $0.slot != chat.slot } ? .lead : nil
}

public struct Row: Equatable, Identifiable, Sendable {
    public var id: String { slot }
    public var slot: String
    public var title: String
    public var provider: String
    public var project: String
    /// The colour the Mac's window gives the project ("#rrggbb"), when it said.
    public var projectColor: String?
    /// The tile's letter: the project's first (a team's agent: its role's), else the title's.
    public var initial: String
    public var status: ChatStatus
    public var activeAt: Int
    /// What is said at the right: "Asleep", "4 min", "Needs you", "Stopped"; nil while working (a moving bar shows).
    public var note: String?
    /// Claude has gone on in it since it was last shown on this phone, and it is waiting.
    public var unread: Bool
    /// Where the chat stands in the list: 0 needs you, 1 working, 2 the rest (idle, asleep, stopped).
    public var rank: Int
    /// What the chat is ordered by within its rank, newest first: when it started (working), else when it was last active.
    public var sortAt: Int
    /// Pinned to the top of the list on this phone.
    public var pinned: Bool
    /// One short line of what it is doing or last said, when the Mac sent one.
    public var preview: String?
    /// How long it has been working ("4 min"), once it has been for a while.
    public var elapsed: String?
    /// A thread: its role as the Mac names it ("Reviewer").
    public var role: String?
    /// A chat with threads: its threads, folded under it, and what they add up to.
    public var team: Team?
    public var teamKind: TeamKind?
    /// The chat is its project's coordinator.
    public var coordinator = false
}

/// A chat's threads as its row holds them.
public struct Team: Equatable, Sendable {
    public var agents: [Row]
    public var working: Int
    public var needsYou: Int

    public init(agents: [Row], working: Int, needsYou: Int) {
        self.agents = agents
        self.working = working
        self.needsYou = needsYou
    }
}

/// How a chat's threads stand, as the Mac's line over its box says it: "3 threads · 1 needs you · 2 working".
public func teamSummary(_ team: Team) -> String {
    threadsLine(total: team.agents.count, working: team.working, needsYou: team.needsYou)
}

func threadsLine(total n: Int, working: Int, needsYou: Int, ready: Int = 0) -> String {
    var parts = [n == 1 ? "1 thread" : "\(n) threads"]
    if needsYou > 0 { parts.append(needsYou == 1 ? "1 needs you" : "\(needsYou) need you") }
    if ready > 0 { parts.append(n == 1 && needsYou == 0 && working == 0 ? "ready to merge" : "\(ready) ready to merge") }
    if working > 0 { parts.append(n == 1 && needsYou == 0 && ready == 0 ? "working" : "\(working) working") }
    if needsYou == 0, working == 0, ready == 0 { parts.append("all idle") }
    return parts.joined(separator: " · ")
}

private func statusNote(_ c: RemoteChat, now: Int) -> String? {
    switch c.status {
    case .needsYou: "Needs you"
    case .working: nil
    case .idle: ago(c.activeAt, now: now)
    case .asleep: "Asleep"
    case .ended: "Stopped"
    default: nil
    }
}

private func rank(_ s: ChatStatus) -> Int {
    switch s {
    case .needsYou: 0
    case .working: 1
    default: 2
    }
}

/// Whether a chat has something new: it is waiting, and has moved on since `seen` (where this phone last showed it; nil while
/// that isn't known).
public func isUnread(_ c: RemoteChat, seen: [String: Int]?) -> Bool {
    guard let seen else { return false }
    return c.status == .idle && c.activeAt > (seen[c.slot] ?? 0)
}

/// The list's order: pinned first, then what needs you, then what is working, then the rest, each the newest first. A working
/// chat is ordered by when it started, which holds still while it works. Ties fall to the slot, so the order is always the same.
public func byOrder(_ a: Row, _ b: Row) -> Bool {
    if a.pinned != b.pinned { return a.pinned }
    if a.rank != b.rank { return a.rank < b.rank }
    if a.sortAt != b.sortAt { return a.sortAt > b.sortAt }
    return a.slot < b.slot
}

/// An agent's name without its role at the front ("qa-tester-number-gate", a QA tester's, is "number-gate"). A name that is only
/// its role stays as it is.
public func withoutRole(_ name: String, _ role: String?) -> String {
    guard let role else { return name }
    let slug = role.lowercased().replacingOccurrences(of: "[^a-z0-9]+", with: "-", options: .regularExpression).trimmingCharacters(in: CharacterSet(charactersIn: "-"))
    guard !slug.isEmpty, name.lowercased().hasPrefix("\(slug)-") else { return name }
    let rest = String(name.dropFirst(slug.count + 1)).replacingOccurrences(of: "^[-_\\s]+", with: "", options: .regularExpression)
    return rest.isEmpty ? name : rest
}

private func trimmed(_ s: String?) -> String? {
    guard let t = s?.trimmingCharacters(in: .whitespacesAndNewlines), !t.isEmpty else { return nil }
    return t
}

/// Every chat as a row, in the list's order. `workingSince` is when each working chat was first seen working. A chat's threads
/// are folded under its row, and it stands where its most pressing one would. A thread whose chat isn't listed is a row of its
/// own.
public func rows(_ chats: [RemoteChat], now: Int, seen: [String: Int]? = nil, workingSince: [String: Int] = [:], pins: [String] = []) -> [Row] {
    let all = chats.map { c -> Row in
        let role = trimmed(c.role)
        let title = trimmed(withoutRole(c.title?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "", role)) ?? role ?? "New chat"
        let sortAt = c.status == .working ? workingSince[c.slot] ?? c.activeAt : c.activeAt
        let spent = c.status == .working ? ago(sortAt, now: now) : "now"
        let initial = (role ?? trimmed(c.project) ?? title).first.map { String($0).uppercased() } ?? "?"
        return Row(
            slot: c.slot, title: title, provider: trimmed(c.provider) ?? "Claude", project: c.project ?? "", projectColor: projectColorOf(c.projectColor),
            initial: initial, status: c.status, activeAt: c.activeAt, note: statusNote(c, now: now), unread: isUnread(c, seen: seen), rank: rank(c.status),
            sortAt: sortAt, pinned: pins.contains(c.slot), preview: trimmed(c.preview), elapsed: spent == "now" ? nil : spent, role: role, team: nil, teamKind: teamKindOf(c, in: chats), coordinator: c.coordinator == true
        )
    }
    let bySlot = Dictionary(all.map { ($0.slot, $0) }, uniquingKeysWith: { a, _ in a })
    var leadOf: [String: String] = [:]
    var agentsOf: [String: [Row]] = [:]
    for c in chats {
        guard let lead = c.lead, lead != c.slot, bySlot[lead] != nil, let row = bySlot[c.slot] else { continue }
        leadOf[c.slot] = lead
        agentsOf[lead, default: []].append(row)
    }
    return all.filter { leadOf[$0.slot] == nil }.map { r -> Row in
        guard let agents = agentsOf[r.slot] else { return r }
        let sorted = agents.sorted(by: byOrder)
        let members = [r] + sorted
        let top = members.map(\.rank).min() ?? r.rank
        var lead = r
        lead.rank = top
        lead.sortAt = members.filter { $0.rank == top }.map(\.sortAt).max() ?? r.sortAt
        let team = Team(agents: sorted, working: sorted.filter { $0.status == .working }.count, needsYou: sorted.filter { $0.status == .needsYou }.count)
        lead.team = team
        lead.unread = r.unread || sorted.contains { $0.unread }
        if team.needsYou > 0, r.status != .working { lead.note = "Needs you" }
        return lead
    }.sorted(by: byOrder)
}

/// The labelled stretches of the recent list.
public enum SectionKey: String, Sendable, CaseIterable {
    case pinned, working, earlier

    public var label: String {
        switch self {
        case .pinned: "Pinned"
        case .working: "Working"
        case .earlier: "Earlier"
        }
    }
}

public struct Section: Equatable, Identifiable, Sendable {
    public var id: SectionKey { key }
    public var key: SectionKey
    public var label: String { key.label }
    public var rows: [Row]
}

/// The rows of the list (already in order) cut into the stretches Saffron & Ink's Chats board has: Pinned, then Working (a chat
/// that waits on you is mid-turn too, and comes first in it), then Earlier, everything that has finished.
public func sections(_ list: [Row]) -> [Section] {
    var by: [SectionKey: [Row]] = [:]
    for r in list {
        let key: SectionKey = r.pinned ? .pinned : r.rank <= 1 ? .working : .earlier
        by[key, default: []].append(r)
    }
    return SectionKey.allCases.compactMap { key in by[key].map { Section(key: key, rows: $0) } }
}

/// Whether a chat answers a search: every word typed is somewhere in its title, project, role or preview (case aside); nothing
/// typed matches all. A team answers when its Lead or one of its agents does.
public func matches(_ r: Row, _ query: String) -> Bool {
    let words = query.lowercased().split(whereSeparator: \.isWhitespace)
    if words.isEmpty { return true }
    let text = "\(r.title) \(r.project) \(r.role ?? "") \(r.preview ?? "")".lowercased()
    return words.allSatisfy { text.contains($0) } || (r.team?.agents.contains { matches($0, query) } ?? false)
}

/// How Home lists the chats: all of them, the most recent first, or under their project.
public enum Grouping: String, Sendable, CaseIterable {
    case recent, project
}

public struct Group: Equatable, Identifiable, Sendable {
    public var id: String { project }
    /// The project's name; "" for chats with none.
    public var project: String
    public var rows: [Row]
    public var needsYou: Int
    public var unread: Int
    /// How many of its chats Claude works in.
    public var working: Int = 0
    /// The project's colour, from the first of its chats the Mac gave one.
    public var color: String? = nil
    /// Its letter, as its chats' tiles show it.
    public var initial: String = ""
    /// When the last of its chats (or their agents) moved.
    public var latestAt: Int = 0
}

/// The rows under their projects, in the list's order inside each. The projects are by name (chats with no project last) and stay
/// where they are however their chats move.
public func groups(_ list: [Row]) -> [Group] {
    var order: [String] = []
    var byProject: [String: [Row]] = [:]
    for r in list {
        if byProject[r.project] == nil { order.append(r.project) }
        byProject[r.project, default: []].append(r)
    }
    return order.map { project in
        let rs = byProject[project] ?? []
        return Group(project: project, rows: rs.sorted(by: byOrder), needsYou: rs.reduce(0) { $0 + ($1.status == .needsYou ? 1 : 0) + ($1.team?.needsYou ?? 0) }, unread: rs.filter(\.unread).count,
                     working: rs.filter { $0.status == .working }.count, color: rs.lazy.compactMap(\.projectColor).first, initial: rs.first?.initial ?? "",
                     latestAt: rs.flatMap { [$0] + ($0.team?.agents ?? []) }.map(\.activeAt).max() ?? 0)
    }.sorted { a, b in
        if a.project.isEmpty != b.project.isEmpty { return b.project.isEmpty }
        let c = a.project.compare(b.project, options: .caseInsensitive)
        return c == .orderedSame ? a.project < b.project : c == .orderedAscending
    }
}

/// A chat's grey line under its title in a project's card: what it is doing while it works ("editing 3 files"), "needs you",
/// "asleep", "stopped", or when it was done ("done 01:10").
public func standingLine(_ row: Row, now: Int) -> String {
    switch row.status {
    case .working:
        guard let said = row.preview, let first = said.first else { return "working" }
        return first.lowercased() + said.dropFirst()
    case .needsYou: return "needs you"
    case .asleep: return "asleep"
    case .ended: return "stopped"
    default: return doneWhen(row.activeAt, now: now)
    }
}

/// A project's line on Home, and how it is coloured.
public struct ProjectLine: Equatable, Sendable {
    public enum Tone: Equatable, Sendable { case needsYou, working, plain }
    public var text: String
    public var tone: Tone
    public init(text: String, tone: Tone) {
        self.text = text
        self.tone = tone
    }
}

/// A project's line under its name on Home: what needs you ("1 needs you · 2 working"); else what its one working chat is doing
/// ("Running the tests", or "2 working"); else its latest chat, what is new and how many it has ("Plant badges · 1 new · 4 chats").
public func projectLine(_ g: Group) -> ProjectLine {
    if g.needsYou > 0 {
        var text = g.needsYou == 1 ? "1 needs you" : "\(g.needsYou) need you"
        if g.working > 0 { text += " · \(g.working) working" }
        return ProjectLine(text: text, tone: .needsYou)
    }
    if g.working > 1 { return ProjectLine(text: "\(g.working) working", tone: .working) }
    if g.working == 1 {
        let doing = g.rows.first { $0.status == .working }?.preview?.trimmingCharacters(in: .whitespacesAndNewlines)
        return ProjectLine(text: doing.flatMap { $0.isEmpty ? nil : $0 } ?? "Working", tone: .working)
    }
    var parts: [String] = []
    if let latest = g.rows.max(by: { $0.activeAt < $1.activeAt }) { parts.append(latest.title) }
    if g.unread > 0 { parts.append("\(g.unread) new") }
    if g.rows.count > 1 { parts.append("\(g.rows.count) chats") }
    return ProjectLine(text: parts.joined(separator: " · "), tone: .plain)
}

/// Home's Needs you card: the oldest thing waiting, large, with how many more wait behind it.
public struct Hero: Equatable, Sendable {
    public var slot: String
    public var requestId: String
    /// "Needs you · lantern"
    public var kicker: String
    /// The chat's name.
    public var title: String
    /// What it asks, in words: a command's purpose, a question, "Approve push the branch?".
    public var ask: String
    /// A command or path to read before allowing, set as code.
    public var code: String?
    /// What Claude says about an approval.
    public var note: String?
    /// Whether it is allowed or denied (a swipe on the card); a question is answered in its sheet.
    public var allows: Bool
    /// "2 more need you", or nil.
    public var more: String?
    /// For a thread: "Thread in <the chat that started it>".
    public var thread: String? = nil
}

/// What the chat `open` already asks in its own box, by request id: everything waiting in it (docked in place of the box, or in
/// its conversation), and, when none of its own docks, the thread question docked there instead (as the chat screen picks it).
/// A Needs you card beside that chat skips these, so one ask isn't shown twice on the same screen.
public func askedIn(_ open: String?, waiting: [Waiting], chats: [RemoteChat]) -> Set<String> {
    guard let open else { return [] }
    let own = waiting.filter { $0.slot == open }
    var ids = Set(own.map(\.requestId))
    let docks = own.contains { docksInPlaceOfBox(PromptItem(id: $0.requestId, toolName: $0.toolName, input: $0.input, state: .open, by: nil)) }
    if !docks, let thread = threadQuestionOf(chats, waiting: waiting, lead: open) { ids.insert(thread.prompt.id) }
    return ids
}

/// The card for what waits (`list` oldest first, as `cards` gives it), or nil when nothing does. In a project (`in`), only what
/// waits in it, and the card doesn't name the project (it is the page's title). `skipping`: request ids shown elsewhere on the
/// same screen (the open chat's box, the project card beside Home), which the card neither shows nor counts.
public func heroOf(_ all: [Card], in only: String? = nil, skipping: Set<String> = []) -> Hero? {
    let inProject = only.map { p in all.filter { ($0.chat?.project?.trimmingCharacters(in: .whitespaces) ?? "") == p } } ?? all
    let list = inProject.filter { !skipping.contains($0.waiting.requestId) }
    guard let c = list.first else { return nil }
    let project = only == nil ? c.chat?.project?.trimmingCharacters(in: .whitespaces) ?? "" : ""
    let approval = approvalOf(c.waiting.toolName, c.waiting.input)
    let others = list.count - 1
    return Hero(
        slot: c.waiting.slot, requestId: c.waiting.requestId, kicker: project.isEmpty ? "Needs you" : "Needs you · \(project)",
        title: c.waiting.chatTitle ?? c.chat?.title ?? "A chat", ask: c.view.title,
        code: approval == nil && c.view.kind == .allow ? c.view.detail : nil, note: approval.flatMap { $0.why.isEmpty ? nil : $0.why },
        allows: c.view.kind == .allow, more: others == 0 ? nil : others == 1 ? "1 more needs you" : "\(others) more need you",
        thread: c.thread.map { "Thread in \($0)" }
    )
}

/// A chat at work on the calm card: its name, and where it is and what it is doing ("lantern · Writing HomeView.swift"; in a
/// project, without the project, and how long it has been at it).
public struct CalmRun: Equatable, Sendable {
    public var slot: String
    public var title: String
    public var line: String
}

/// What the Needs you card turns into when nothing needs you: what works, and what finished last.
public struct Calm: Equatable, Sendable {
    /// "All clear · 2 working"
    public var kicker: String
    /// "Nothing needs you" (in a project: "… here")
    public var title: String
    /// The first three at work.
    public var running: [CalmRun]
    /// How many more work beyond them.
    public var more: Int
    /// The chat that finished last, and when (nil when none did at a time the Mac knows).
    public var last: (slot: String, title: String, at: Int)?

    public static func == (a: Calm, b: Calm) -> Bool {
        a.kicker == b.kicker && a.title == b.title && a.running == b.running && a.more == b.more
            && a.last?.slot == b.last?.slot && a.last?.title == b.last?.title && a.last?.at == b.last?.at
    }
}

/// The calm card for `list` (the rows, in their order), or for one project's (`in`). `elsewhere`: something does need you, but
/// it is shown beside this card (in the open chat, or the project's own card), so the card says nothing *else* does.
public func calmOf(_ list: [Row], in only: String? = nil, elsewhere: Bool = false) -> Calm {
    let mine = only.map { p in list.filter { $0.project == p } } ?? list
    let working = mine.filter { $0.status == .working }
    let running = working.prefix(3).map { r in
        let doing = r.preview?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty ?? "Working"
        let line = only == nil ? [r.project.nilIfEmpty, doing].compactMap { $0 }.joined(separator: " · ") : [doing, r.elapsed].compactMap { $0 }.joined(separator: " · ")
        return CalmRun(slot: r.slot, title: r.title, line: line)
    }
    let last = mine.filter { ($0.status == .idle || $0.status == .asleep) && $0.activeAt > 0 }.max { $0.activeAt < $1.activeAt }
    return Calm(
        kicker: (elsewhere ? "All else clear" : "All clear") + (working.isEmpty ? "" : " · \(working.count) working"),
        title: "Nothing \(elsewhere ? "else " : "")needs you\(only == nil ? "" : " here")",
        running: Array(running), more: max(0, working.count - 3),
        last: last.map { ($0.slot, $0.title, $0.activeAt) }
    )
}

private extension String {
    var nilIfEmpty: String? { isEmpty ? nil : self }
}
