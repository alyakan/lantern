import LanternProtocol
import LanternSync

// The files a chat changed, for its Changes sheet (changes.ts), and code from a file quoted in a message (addCode.ts).

public struct ChangedFile: Equatable, Hashable, Sendable, Identifiable {
    public var path: String
    public var added: Int
    public var removed: Int
    public var created: Bool
    /// Removed by the change: the row strikes its name through.
    public var deleted: Bool
    /// A file a link in the chat named that isn't one of the list's: shown, with no counts.
    public var linked: Bool

    public var id: String { path }
    /// The last part of the path.
    public var name: String { path.split(separator: "/").last.map(String.init) ?? path }
    /// The folder it is in, up to three deep ("mobile/src/net"); empty for a bare name.
    public var folder: String { path.split(separator: "/").dropLast().suffix(3).joined(separator: "/") }

    public init(path: String, added: Int, removed: Int, created: Bool = false, deleted: Bool = false, linked: Bool = false) {
        self.path = path
        self.added = added
        self.removed = removed
        self.created = created
        self.deleted = deleted
        self.linked = linked
    }
}

/// One row per file the chat's steps edited, the last edited first; a file edited twice counts both, and is created if it was.
public func changedFiles(_ items: [Item]) -> [ChangedFile] {
    var order: [String] = []
    var byPath: [String: ChangedFile] = [:]
    for item in items {
        guard case let .step(s) = item else { continue }
        for e in s.edits {
            let was = byPath[e.path]
            order.removeAll { $0 == e.path }
            order.append(e.path)
            byPath[e.path] = ChangedFile(path: e.path, added: (was?.added ?? 0) + e.added, removed: (was?.removed ?? 0) + e.removed, created: (was?.created ?? false) || e.created)
        }
    }
    return order.reversed().compactMap { byPath[$0] }
}

/// "3 files · +40 −12", or nil when nothing changed.
public func changesLine(_ files: [ChangedFile]) -> String? {
    guard !files.isEmpty else { return nil }
    let added = files.reduce(0) { $0 + $1.added }, removed = files.reduce(0) { $0 + $1.removed }
    return "\(files.count == 1 ? "1 file" : "\(files.count) files") · +\(added) −\(removed)"
}

/// The changed file a link in the chat names: a link gives the path whole or from the project's folder, so either may end the
/// other (at a "/").
public func changedFileOf(_ files: [ChangedFile], _ path: String) -> String? {
    func ends(_ long: String, _ short: String) -> Bool {
        var s = short
        if s.hasPrefix("./") { s.removeFirst(2) } else if s.hasPrefix("/") { s.removeFirst() }
        return long == short || long.hasSuffix("/" + s)
    }
    return files.first { ends($0.path, path) || ends(path, $0.path) }?.path
}

/// The Mac's list of a view, as rows.
public func fromMac(_ files: [RemoteChangedFile]) -> [ChangedFile] {
    files.map { ChangedFile(path: $0.path, added: $0.added, removed: $0.removed, created: $0.created, deleted: $0.deleted) }
}

/// The rows, with a file a link named first when it isn't one of them.
public func withLinked(_ files: [ChangedFile], _ linked: String?) -> [ChangedFile] {
    guard let linked, changedFileOf(files, linked) == nil else { return files }
    return [ChangedFile(path: linked, added: 0, removed: 0, linked: true)] + files
}

/// The Mac's list of what the chat changed in the order of the chat's own edits, newest first; what it adds (a script's edits) after.
public func inEditOrder(_ files: [ChangedFile], _ edits: [ChangedFile]) -> [ChangedFile] {
    let at = Dictionary(edits.enumerated().map { ($1.path, $0) }, uniquingKeysWith: { a, _ in a })
    return files.enumerated().sorted { a, b in
        let x = at[a.element.path] ?? edits.count, y = at[b.element.path] ?? edits.count
        return x != y ? x < y : a.offset < b.offset
    }.map(\.element)
}

/// The Changes sheet's views, as the Mac's Changes tab names them.
public let changeScopes: [(scope: RemoteChangeScope, label: String)] = [(.chat, "This chat"), (.uncommitted, "Uncommitted"), (.branch, "This branch")]

/// What a view says when it lists nothing.
public func emptyScopeWords(_ scope: RemoteChangeScope) -> String {
    switch scope {
    case .uncommitted: "Nothing uncommitted."
    case .branch: "This branch has no changes of its own yet."
    default: "Nothing changed in this chat yet."
    }
}

// MARK: Code quoted from a file

/// Where code came from: a file's path and its lines, 1-based and inclusive.
public struct CodeFrom: Equatable, Sendable {
    public var path: String
    public var start: Int
    public var end: Int

    public init(path: String, start: Int, end: Int) {
        self.path = path
        self.start = start
        self.end = end
    }
}

/// Code as the fenced block it is sent as: a fence longer than any run of backticks in it, and the file and its lines after the
/// language ("```ts mobile/src/net/connection.ts:84-87"), which the chat's code card shows as its header.
public func fenced(_ code: String, lang: String, from: CodeFrom? = nil) -> String {
    var body = Substring(code)
    while body.first == "\n" { body = body.dropFirst() }
    while body.last?.isWhitespace == true { body = body.dropLast() }
    var longest = 0, run = 0
    for ch in body {
        run = ch == "`" ? run + 1 : 0
        longest = max(longest, run)
    }
    let fence = String(repeating: "`", count: max(3, longest + 1))
    let word = lang.isEmpty ? (from != nil ? "text" : "") : lang
    let where_ = from.map { " \($0.path):\($0.start)-\($0.end)" } ?? ""
    return "\(fence)\(word)\(where_)\n\(body)\n\(fence)"
}

/// The fence word for a file, from its extension; "" when it isn't known.
public func langOfPath(_ path: String) -> String {
    let ext = path.lowercased().split(separator: ".").last.map(String.init) ?? ""
    let known = ["ts": "ts", "tsx": "tsx", "js": "js", "jsx": "jsx", "mjs": "js", "swift": "swift", "rs": "rust", "py": "py", "sh": "sh", "zsh": "sh",
                 "bash": "sh", "json": "json", "md": "md", "css": "css", "html": "html", "kt": "kotlin", "java": "java", "go": "go", "rb": "ruby",
                 "yml": "yaml", "yaml": "yaml", "toml": "toml", "sql": "sql", "c": "c", "h": "c", "cpp": "cpp", "m": "objc", "mm": "objc"]
    return path.contains(".") ? known[ext] ?? "" : ""
}

/// Lines `a` to `b` of a text (1-based, inclusive, in either order), as far as it goes.
public func linesOf(_ text: String, _ a: Int, _ b: Int) -> String {
    let lines = text.split(separator: "\n", omittingEmptySubsequences: false)
    let lo = max(1, min(a, b)), hi = min(lines.count, max(a, b))
    guard lo <= hi else { return "" }
    return lines[(lo - 1) ..< hi].joined(separator: "\n")
}
