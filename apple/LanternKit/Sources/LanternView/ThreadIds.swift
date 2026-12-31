import Foundation
import LanternProtocol
import LanternSync

// Agents call their threads by the short ids their tools use ("w1", "s56"), which mean nothing to the person reading. Where a
// message is drawn, an id of one of the chat's threads shows as that thread's title and opens it; the message itself is kept as
// written. The Mac's is threadIds.ts, with the same rules.

/// The thread an id means.
public struct ThreadRef: Equatable, Hashable, Sendable {
    public var slot: String
    public var name: String

    public init(slot: String, name: String) {
        self.slot = slot
        self.name = name
    }
}

/// What each id in a chat's messages means.
public typealias ThreadIds = [String: ThreadRef]

private func re(_ pattern: String, _ options: NSRegularExpression.Options = []) -> NSRegularExpression {
    // swiftlint:disable:next force_try
    try! NSRegularExpression(pattern: pattern, options: options)
}

/// Ids on their own, or a few with slashes between ("w1/w2"): never part of a word, a path, a branch or a file name.
private let runRe = re(#"(?<![A-Za-z0-9_/.@#~=\\-])[ws][0-9]+(?:/[ws][0-9]+)*(?![A-Za-z0-9_/\\=@-]|\.[A-Za-z0-9_])"#)

/// Words cut at the ids they name; just the words when they name none.
private func split(_ text: String, _ ids: ThreadIds) -> [Span] {
    guard !ids.isEmpty else { return [.text(text)] }
    let ns = text as NSString
    var out: [Span] = []
    var from = 0
    for m in runRe.matches(in: text, range: NSRange(location: 0, length: ns.length)) {
        let refs = ns.substring(with: m.range).split(separator: "/").map { ids[String($0)] }
        // "w1/notes" is a path; so may be "s1/w1" when one of them is no thread.
        guard refs.allSatisfy({ $0 != nil }) else { continue }
        if m.range.location > from { out.append(.text(ns.substring(with: NSRange(location: from, length: m.range.location - from)))) }
        for (i, ref) in refs.compactMap(\.self).enumerated() {
            if i > 0 { out.append(.text("/")) }
            out.append(.thread(ref.name, slot: ref.slot))
        }
        from = m.range.upperBound
    }
    if from < ns.length || out.isEmpty { out.append(.text(ns.substring(from: from))) }
    return out
}

/// How much of the end of `before` names the thread whose id comes next in brackets (`"Login form" (`).
private func namedBefore(_ before: String, _ name: String) -> Int? {
    let name = NSRegularExpression.escapedPattern(for: name)
    return before.range(of: #"(?<![\p{L}\p{N}])["“'‘]?"# + name + #"["”'’]?\s*\($"#, options: .regularExpression).map { before.distance(from: $0.lowerBound, to: before.endIndex) }
}

/// The same for a title after the id (`w1 (Login form)`, `w1 "Login form"`).
private func namedAfter(_ after: String, _ name: String) -> Int? {
    let name = NSRegularExpression.escapedPattern(for: name)
    return after.range(of: #"^\s*(?:\(["“'‘]?"# + name + #"["”'’]?\)|["“]"# + name + #"["”])"#, options: .regularExpression).map { after.distance(from: after.startIndex, to: $0.upperBound) }
}

/// The thread a span is, on its own or as all of what is in bold.
private func threadIn(_ span: Span?) -> String? {
    switch span {
    case let .thread(name, _): name
    case let .bold(_, spans?), let .italic(_, spans?): spans.count == 1 ? threadIn(spans[0]) : nil
    default: nil
    }
}

/// A title said beside its id said once: `"Login form" (w1)`, `**Login form** (w1)`, `**w1** (Login form)`.
private func onceEach(_ spans: [Span]) -> [Span] {
    var out = spans
    var i = 0
    while i < out.count {
        defer { i += 1 }
        guard let name = threadIn(out[i]) else { continue }
        let after: String? = if i + 1 < out.count, case let .text(t) = out[i + 1] { t } else { nil }
        if case .thread = out[i], i > 0, case let .text(before) = out[i - 1], let after, after.hasPrefix(")") {
            if let said = namedBefore(before, name) {
                out[i - 1] = .text(String(before.dropLast(said)))
                out[i + 1] = .text(String(after.dropFirst()))
                continue
            }
            if i > 1, before.range(of: #"^\s*\($"#, options: .regularExpression) != nil, case let .bold(title, _) = out[i - 2], title.trimmingCharacters(in: CharacterSet(charactersIn: "\"“”")) == name {
                out[i - 2] = .bold(name, spans: [out[i]])
                out[i + 1] = .text(String(after.dropFirst()))
                out.removeSubrange((i - 1) ... i)
                i -= 2
                continue
            }
        }
        if let after, let again = namedAfter(after, name) { out[i + 1] = .text(String(after.dropFirst(again))) }
    }
    return out.filter { $0 != .text("") }
}

/// Spans with each id of a thread as that thread, in the words or as `code`; never in a link's own words.
public func linkThreads(_ spans: [Span], _ ids: ThreadIds) -> [Span] {
    guard !ids.isEmpty else { return spans }
    /// What is marked, with its own marks only when it has some.
    func marked(_ text: String, _ inner: [Span]?, _ make: (String, [Span]?) -> Span) -> Span {
        let linked = linkThreads(inner ?? [.text(text)], ids)
        return linked == (inner ?? [.text(text)]) ? make(text, inner) : make(plainText(linked), linked)
    }
    return onceEach(spans.flatMap { span -> [Span] in
        switch span {
        case let .text(t):
            return split(t, ids)
        case let .code(t):
            let pieces = split(t, ids)
            return pieces.contains { if case let .text(rest) = $0 { rest != "/" } else { false } } ? [span] : pieces
        case let .bold(t, inner): return [marked(t, inner) { .bold($0, spans: $1) }]
        case let .italic(t, inner): return [marked(t, inner) { .italic($0, spans: $1) }]
        case let .strike(t, inner): return [marked(t, inner) { .strike($0, spans: $1) }]
        case .link, .file, .thread: return [span]
        }
    })
}

/// A message's blocks with their threads linked; a block of code stays as it is.
public func linkThreads(_ blocks: [Block], _ ids: ThreadIds) -> [Block] {
    guard !ids.isEmpty else { return blocks }
    return blocks.map { block in
        switch block {
        case let .heading(level, spans): return .heading(level: level, spans: linkThreads(spans, ids))
        case let .paragraph(spans): return .paragraph(linkThreads(spans, ids))
        case let .quote(spans): return .quote(linkThreads(spans, ids))
        case var .list(list):
            list.items = list.items.map { linkThreads($0, ids) }
            return .list(list)
        case var .table(table):
            table.head = table.head.map { linkThreads($0, ids) }
            table.rows = table.rows.map { $0.map { linkThreads($0, ids) } }
            return .table(table)
        case .code, .rule: return block
        }
    }
}

/// The words with titles for ids, where nothing in them can be pressed (a button's own words, a question's).
public func withThreadTitles(_ text: String, _ ids: ThreadIds) -> String {
    ids.isEmpty ? text : plainText(linkThreads([.text(text)], ids))
}

/// A note's words, with the thread it is about (`about`, named in them by its title) and any other it names linked.
public func noteSpans(_ text: String, about: ThreadMention?, _ ids: ThreadIds) -> [Span] {
    guard let about, let ref = ids[about.id], let said = text.range(of: about.name) else { return linkThreads([.text(text)], ids) }
    let before = String(text[..<said.lowerBound]), after = String(text[said.upperBound...])
    return (before.isEmpty ? [] : [.text(before)]) + [.thread(ref.name, slot: ref.slot)] + linkThreads([.text(after)], ids)
}

/// A thread as one of Lantern's notes gives it: the id it had then, and its name.
public struct ThreadMention: Equatable, Hashable, Sendable {
    public var id: String
    public var name: String
}

private let noteRe = re(#"^\[Lantern: [^"]*"(.+?)" \(([ws][0-9]+)\)(?: as thread ([ws][0-9]+))?"#)

/// The thread one of Lantern's notes is about. A suggested thread's own id isn't a thread's; the one it was started as is.
func threadMention(_ note: String) -> ThreadMention? {
    let ns = note as NSString
    guard note.hasPrefix("[Lantern: "), let m = noteRe.firstMatch(in: note, range: NSRange(location: 0, length: ns.length)) else { return nil }
    let name = ns.substring(with: m.range(at: 1))
    if m.range(at: 3).location != NSNotFound { return ThreadMention(id: ns.substring(with: m.range(at: 3)), name: name) }
    if note.range(of: #"^\[Lantern: [^"]*suggested thread ""#, options: .regularExpression) != nil { return nil }
    return ThreadMention(id: ns.substring(with: m.range(at: 2)), name: name)
}

/// The ids chat `slot`'s messages can name: its threads (for a thread, those of the chat that started it). A thread that came back
/// after the Mac restarted has a new id, and older messages still have the one it had: that is known by the name Lantern's notes
/// (in `items`, the messages of the chat and of the one that started it) gave with it, when they gave the id only one name and one
/// thread has that name now. Empty for a chat with no threads.
public func threadIdsOf(_ chats: [RemoteChat], slot: String, items: [[Item]]) -> ThreadIds {
    let lead = chats.first { $0.slot == slot }?.lead ?? slot
    let threads = chats.compactMap { c -> ThreadRef? in
        guard c.lead == lead, c.slot != lead, let name = c.title?.trimmingCharacters(in: .whitespacesAndNewlines), !name.isEmpty else { return nil }
        return ThreadRef(slot: c.slot, name: name)
    }
    guard !threads.isEmpty else { return [:] }
    var names: [String: Set<String>] = [:]
    for case let .user(u) in items.joined() where u.text.contains("[Lantern: ") {
        for note in u.text.components(separatedBy: "\n\n") {
            if let m = threadMention(note) { names[m.id, default: []].insert(m.name) }
        }
    }
    var ids: ThreadIds = [:]
    for (id, given) in names where given.count == 1 {
        let now = threads.filter { given.contains($0.name) }
        if now.count == 1 { ids[id] = now[0] }
    }
    // An id in use now means that thread. Only the Mac's first chat has the same id at every launch: what Lantern said decides.
    for t in threads where t.slot != "s1" || names["s1"] == nil { ids[t.slot] = t }
    return ids
}
