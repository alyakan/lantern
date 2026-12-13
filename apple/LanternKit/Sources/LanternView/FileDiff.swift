import Foundation

// A file's change as the Mac sends it (a unified diff) read into rows a screen can draw: each line with its number in the old and
// the new file, told apart by kind and not by a "+" or "-" in front of it. The text is only drawn, never run, so a line the parser
// can't place is kept as the text it is (fileDiff.ts).

public enum DiffKind: String, Sendable {
    case add, del, ctx, gap, note
}

public struct DiffRow: Equatable, Hashable, Sendable {
    public var kind: DiffKind
    /// The line's number in the file before the change (nil for an added line, or when the diff gave none).
    public var oldNo: Int?
    /// The line's number in the file after it (nil for a removed line, or when the diff gave none).
    public var newNo: Int?
    /// The line without its "+", "-" or space. For a gap, how many unchanged lines it hides ("" when the diff can't say); for a
    /// note, the words.
    public var text: String

    public init(kind: DiffKind, oldNo: Int?, newNo: Int?, text: String) {
        self.kind = kind
        self.oldNo = oldNo
        self.newNo = newNo
        self.text = text
    }
}

/// What the Mac puts in place of the rest of a diff it cut short.
public let cutWords = "… (cut short: the rest is on your Mac)"

/// A hunk's header: where it starts in the old file and in the new.
private func hunkStart(_ line: String) -> (old: Int, new: Int)? {
    guard line.hasPrefix("@@ -") else { return nil }
    let parts = line.dropFirst(4).split(separator: " ", maxSplits: 2)
    guard parts.count >= 2, parts[1].hasPrefix("+"),
          let old = Int(parts[0].split(separator: ",")[0]),
          let new = Int(parts[1].dropFirst().split(separator: ",")[0]),
          parts.count == 3 ? parts[2].hasPrefix("@@") : false
    else { return nil }
    return (old, new)
}

private func isHeader(_ line: String) -> Bool {
    line.hasPrefix("---") || line.hasPrefix("+++") || line.hasPrefix("diff ") || line.hasPrefix("index ")
}

/// The rows of a unified diff. Its file headers are left out, and each place the diff skips lines is one gap row. A text with no
/// "@@" in it is read by its first characters alone, with no numbers.
public func parseUnifiedDiff(_ text: String) -> [DiffRow] {
    var lines = text.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
    if lines.last == "" { lines.removeLast() }
    let hunked = lines.contains { hunkStart($0) != nil }
    var rows: [DiffRow] = []
    var inHunk = !hunked
    var seen = false
    var oldNo: Int?
    var newNo: Int?
    for line in lines {
        if line.hasPrefix(cutWords) {
            rows.append(DiffRow(kind: .note, oldNo: nil, newNo: nil, text: line))
            continue
        }
        if let h = hunkStart(line) {
            // Lines above the first change are skipped too, unless the change starts at the top. A gap counts the lines it
            // hides, in the new file (in the old one for a deleted file, which has no new lines).
            if seen || max(h.old, h.new) > 1 {
                let hidden = h.new != 0 ? h.new - (newNo ?? 1) : h.old - (oldNo ?? 1)
                rows.append(DiffRow(kind: .gap, oldNo: nil, newNo: nil, text: hidden > 0 ? String(hidden) : ""))
            }
            oldNo = h.old
            newNo = h.new
            inHunk = true
            seen = true
            continue
        }
        // The file headers only count before a hunk (inside one, "--- x" is a removed "-- x"); with no hunk at all they count anywhere.
        if !inHunk || !hunked, isHeader(line) { continue }
        // Words that are not a diff's line are kept whole as a note, never cut or hidden.
        guard inHunk else {
            rows.append(DiffRow(kind: .note, oldNo: nil, newNo: nil, text: line))
            continue
        }
        let rest = String(line.dropFirst())
        switch line.first {
        case "+":
            rows.append(DiffRow(kind: .add, oldNo: nil, newNo: newNo, text: rest))
            newNo = newNo.map { $0 + 1 }
        case "-":
            rows.append(DiffRow(kind: .del, oldNo: oldNo, newNo: nil, text: rest))
            oldNo = oldNo.map { $0 + 1 }
        case "\\":
            // "\ No newline at end of file": about the line before it, not a line.
            break
        case " ", nil:
            rows.append(DiffRow(kind: .ctx, oldNo: oldNo, newNo: newNo, text: rest))
            oldNo = oldNo.map { $0 + 1 }
            newNo = newNo.map { $0 + 1 }
        default:
            rows.append(DiffRow(kind: .note, oldNo: nil, newNo: nil, text: line))
        }
    }
    return rows
}

/// How many digits the line-number columns need: the longest number in the change, at least two.
public func gutterDigits(_ rows: [DiffRow]) -> Int {
    let top = rows.flatMap { [$0.oldNo ?? 0, $0.newNo ?? 0] }.max() ?? 0
    return max(String(top).count, 2)
}

/// A gap in words, as GitHub says it: "37 unchanged lines".
public func gapWords(_ row: DiffRow) -> String {
    guard let n = Int(row.text), n > 0 else { return "Unchanged lines" }
    return n == 1 ? "1 unchanged line" : "\(n) unchanged lines"
}

private let extensions = ["mjs": "js", "cjs": "js", "mts": "ts", "cts": "ts", "h": "c", "hpp": "cpp", "cc": "cpp", "hh": "cpp", "jsonc": "json", "json5": "json", "plist": "xml", "svg": "xml", "htm": "html", "scss": "css", "less": "css", "markdown": "md", "mdx": "md"]

/// The name of a file's language: its extension, said the way the colouring knows it.
public func languageOf(_ path: String) -> String {
    let name = path.split(separator: "/").last.map(String.init) ?? ""
    guard let dot = name.lastIndex(of: "."), dot > name.startIndex else { return "" }
    let ext = name[name.index(after: dot)...].lowercased()
    return extensions[ext] ?? ext
}

/// `lines` without the indent every one that isn't blank shares (tabs and spaces alike, character for character), so a change
/// deep in a file wraps in a phone's width instead of spending it on indent. Blank lines lose theirs.
public func dedent(_ lines: [String]) -> [String] {
    let indents = lines.compactMap { line -> Substring? in
        let lead = line.prefix { $0 == " " || $0 == "\t" }
        return lead.count == line.count ? nil : lead
    }
    guard var shared = indents.first else { return lines.map { $0.allSatisfy { $0 == " " || $0 == "\t" } ? "" : $0 } }
    for lead in indents.dropFirst() {
        shared = shared.prefix(zip(shared, lead).prefix { $0 == $1 }.count)
        if shared.isEmpty { break }
    }
    return lines.map { line in
        if line.allSatisfy({ $0 == " " || $0 == "\t" }) { return "" }
        return String(line.dropFirst(shared.count))
    }
}

/// A change's rows with the indent its lines share taken off (gaps and notes are left as they are).
public func dedentRows(_ rows: [DiffRow]) -> [DiffRow] {
    let code = rows.indices.filter { [.add, .del, .ctx].contains(rows[$0].kind) }
    let texts = dedent(code.map { rows[$0].text })
    var out = rows
    for (i, text) in zip(code, texts) { out[i].text = text }
    return out
}
