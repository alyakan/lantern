import Foundation

// Code added to a message from the + ("Add code"): held above the box as a code card until it is sent, then sent as a fenced
// block, so Claude reads it as code and the chat shows it in its own code card. The React Native app's addCode.ts.

/// The languages offered, the fence word each is written with; "" is plain text.
public let codeLangs: [(id: String, label: String)] = [
    ("", "Plain"), ("ts", "TypeScript"), ("swift", "Swift"), ("rust", "Rust"), ("py", "Python"), ("sh", "Shell"), ("json", "JSON"),
]

private func says(_ text: String, _ pattern: String) -> Bool {
    guard let regex = try? Regex(pattern) else { return false }
    return text.contains(regex.anchorsMatchLineEndings())
}

/// A guess at the language of what was pasted, from the marks languages leave; plain when nothing says.
public func guessLang(_ code: String) -> String {
    let t = code.trimmingCharacters(in: .whitespacesAndNewlines)
    if let first = t.first, let last = t.last, "{[".contains(first), "}]".contains(last),
       (try? JSONSerialization.jsonObject(with: Data(t.utf8))) != nil {
        return "json"
    }
    if says(t, #"^\s*(fn |let mut |use [a-z_]+::|impl |pub (fn|struct|enum) )"#) { return "rust" }
    if says(t, #"^\s*(func |guard let |import (SwiftUI|UIKit|Foundation)|@State |struct \w+: View)"#) { return "swift" }
    if says(t, #"^\s*(def |from \w+ import |import \w+$|class \w+(\(.*\))?:$)"#) { return "py" }
    if says(t, #"^\s*(const |let |export |import .* from |interface |type \w+ =|function )"#) { return "ts" }
    if says(t, #"^\s*(\$ |npm |npx |git |cd |brew |cargo |xcrun |sudo )"#) { return "sh" }
    return ""
}

/// A fenced block taken apart again (for its card).
public struct Unfenced: Equatable, Sendable {
    public var lang: String
    public var code: String
    public var path: String?
    public var start: Int?
    public var end: Int?
    public init(lang: String, code: String, path: String? = nil, start: Int? = nil, end: Int? = nil) {
        self.lang = lang
        self.code = code
        self.path = path
        self.start = start
        self.end = end
    }
}

/// Its language, its lines, and the file and lines it is from; nil when the text isn't one fenced block.
public func unfenced(_ text: String) -> Unfenced? {
    let lines = text.components(separatedBy: "\n")
    guard lines.count >= 3, let open = lines.first, let close = lines.last else { return nil }
    let fence = String(open.prefix { $0 == "`" })
    guard fence.count >= 3, close == fence else { return nil }
    let info = open.dropFirst(fence.count)
    guard !info.contains("`") else { return nil }
    let code = lines.dropFirst().dropLast().joined(separator: "\n")
    let words = info.split(whereSeparator: \.isWhitespace).map(String.init)
    let lang = words.first ?? ""
    let rest = words.dropFirst().joined(separator: " ")
    if let colon = rest.lastIndex(of: ":") {
        let range = rest[rest.index(after: colon)...].split(separator: "-")
        if range.count == 2, let start = Int(range[0]), let end = Int(range[1]), colon > rest.startIndex {
            return Unfenced(lang: lang == "text" ? "" : lang, code: code, path: String(rest[..<colon]), start: start, end: end)
        }
    }
    return Unfenced(lang: lang, code: code)
}

/// A file's name and the folder it is in, from its path: ("connection.ts", "mobile/src/net").
public func nameAndDir(_ path: String) -> (name: String, dir: String) {
    guard let slash = path.lastIndex(of: "/") else { return (path, "") }
    return (String(path[path.index(after: slash)...]), String(path[..<slash]))
}

/// The label a language goes by on a card ("TS"), or "Code" for plain text.
public func langTag(_ lang: String) -> String { lang.isEmpty ? "Code" : lang.uppercased() }

/// The lines of a file picked to add, 1-based and inclusive.
public struct LinePick: Equatable, Sendable {
    public var start: Int
    public var end: Int
    public init(start: Int, end: Int) {
        self.start = start
        self.end = end
    }

    /// "4" or "4–9", after the button's words.
    public var label: String { start == end ? "\(start)" : "\(start)–\(end)" }
}

/// A tap on line `n`: a tap on the one line picked unpicks it; with one line picked, a tap elsewhere picks the lines between;
/// otherwise it picks that line alone.
public func pickLine(_ pick: LinePick?, _ n: Int) -> LinePick? {
    guard let pick, pick.start == pick.end else { return LinePick(start: n, end: n) }
    if pick.start == n { return nil }
    return LinePick(start: min(pick.start, n), end: max(pick.start, n))
}
