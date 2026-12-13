import Foundation

// The markdown Claude writes in a chat, as blocks and spans a screen can draw: headings, paragraphs, lists (nested, loose, with
// task boxes), tables, rules, code blocks and quotes; code, bold, italic, strikethrough and links inside text. Not a full
// markdown: what isn't understood is shown as the text it is (markdown.ts).

/// Bold, italic and strikethrough hold what is marked as text, and as spans too when it has marks of its own (`**`code`**`).
public indirect enum Span: Equatable, Hashable, Sendable {
    case text(String)
    case code(String)
    case bold(String, spans: [Span]? = nil)
    case italic(String, spans: [Span]? = nil)
    case strike(String, spans: [Span]? = nil)
    case link(String, url: String, spans: [Span]? = nil)
    /// A link to a file on the Mac (`[a.ts:35](/repo/src/a.ts#L35)`): its path, and the line it points at.
    case file(String, path: String, line: Int?, spans: [Span]? = nil)

    public var text: String {
        switch self {
        case let .text(t), let .code(t), let .bold(t, _), let .italic(t, _), let .strike(t, _), let .link(t, _, _), let .file(t, _, _, _): t
        }
    }
}

public enum Align: Sendable { case left, center, right }

/// One item of a list: how deep it sits, the mark before it, and whether it is a task box (nil: not one).
public struct ListMeta: Equatable, Hashable, Sendable {
    public var depth: Int
    public var marker: String
    public var checked: Bool?
}

public struct CodeBlock: Equatable, Hashable, Sendable {
    public var lang: String
    public var text: String
    /// The file it is from, when the fence names one ("```rust lib.rs").
    public var title: String?
    /// The number of its first line, when the fence says it ("```rust lib.rs:94").
    public var start: Int?
    /// Its last line's, when the fence gives a range ("lib.rs:94-97").
    public var end: Int?

    public init(lang: String, text: String, title: String? = nil, start: Int? = nil, end: Int? = nil) {
        self.lang = lang
        self.text = text
        self.title = title
        self.start = start
        self.end = end
    }
}

public struct ListBlock: Equatable, Hashable, Sendable {
    public var ordered: Bool
    public var items: [[Span]]
    public var meta: [ListMeta]
}

public struct TableBlock: Equatable, Hashable, Sendable {
    public var align: [Align]
    public var head: [[Span]]
    public var rows: [[[Span]]]
}

public enum BlockKind: String, Sendable {
    case heading, paragraph, code, list, quote, table, rule
}

public enum Block: Equatable, Hashable, Sendable {
    case heading(level: Int, spans: [Span])
    case paragraph([Span])
    case code(CodeBlock)
    case list(ListBlock)
    case quote([Span])
    case table(TableBlock)
    case rule

    public var kind: BlockKind {
        switch self {
        case .heading: .heading
        case .paragraph: .paragraph
        case .code: .code
        case .list: .list
        case .quote: .quote
        case .table: .table
        case .rule: .rule
        }
    }
}

/// What a run of spans reads as, without its marks.
public func plainText(_ spans: [Span]) -> String {
    spans.map(\.text).joined()
}

private func re(_ pattern: String) -> Regex<AnyRegexOutput> { try! Regex(pattern) }

nonisolated(unsafe) private let linkRe = re(#"\[((?:`[^`\n]*`|[^\]`\n])+)\]\((https?://[^)\s]+)\)"#)
nonisolated(unsafe) private let fileLinkRe = re(#"\[((?:`[^`\n]*`|[^\]`\n])+)\]\(([^)\s]+)\)"#)
nonisolated(unsafe) private let codeRe = re(#"`([^`\n]+)`"#)
nonisolated(unsafe) private let boldRe = re(#"(?:\*\*([^*\n]+)\*\*|__([^_\n]+)__)"#)
nonisolated(unsafe) private let strikeRe = re(#"~~([^~\n]+)~~"#)
nonisolated(unsafe) private let italicRe = re(#"(?:\*([^*\s][^*\n]*)\*|_([^_\s][^_\n]*)_)"#)
nonisolated(unsafe) private let bareRe = re(#"https?://[^\s<>]+"#)
/// Where a mark can start: anything else is plain text, taken a run at a time.
private let markStart: Set<Character> = ["[", "`", "*", "_", "~", "h"]

/// The captures of a match, nil where a group took no part.
private func caps(_ m: Regex<AnyRegexOutput>.Match) -> [String?] {
    m.output.map { $0.substring.map(String.init) }
}

/// A word character as JavaScript's `\w` reads one (ASCII letters, digits and the underscore).
private func isWord(_ c: Character?) -> Bool {
    guard let c, c.isASCII else { return false }
    return c.isLetter || c.isNumber || c == "_"
}

private func marked(_ make: (String, [Span]?) -> Span, _ inner: String) -> Span {
    let spans = parseInline(inner)
    if spans.count == 1, case .text = spans[0] { return make(inner, nil) }
    return make(inner, spans)
}

/// A link's words, with their marks only when they have some.
private func labelled(_ label: String) -> (text: String, spans: [Span]?) {
    let spans = parseInline(label)
    if spans.count == 1, case .text = spans[0] { return (label, nil) }
    return (plainText(spans), spans)
}

/// A link's target as a file on the Mac: a path (absolute, or relative with no scheme; a folder or a dot in it), maybe with a
/// `#L35` line.
private func fileTarget(_ url: String) -> (path: String, line: Int?)? {
    let parts = url.split(separator: "#", maxSplits: 1, omittingEmptySubsequences: false)
    let raw = String(parts[0])
    let anchor = parts.count > 1 ? String(parts[1]) : ""
    guard !raw.isEmpty, !raw.contains(":"), raw.contains(where: { $0 == "/" || $0 == "." }) else { return nil }
    let path = raw.removingPercentEncoding ?? raw
    var line: Int?
    if anchor.hasPrefix("L") { line = Int(anchor.dropFirst().prefix { $0.isASCII && $0.isNumber }) }
    return (path, line)
}

/// [links](url) first (their words may hold code), then code, **bold**, *italic*, ~~strikethrough~~ and bare links; unmatched
/// marks stay as text.
public func parseInline(_ s: String) -> [Span] {
    var out: [Span] = []
    var text = ""
    func flush() {
        if !text.isEmpty { out.append(.text(text)) }
        text = ""
    }
    var i = s.startIndex
    while i < s.endIndex {
        // Plain text up to where the next mark could start.
        var to = i
        while to < s.endIndex, !markStart.contains(s[to]) { to = s.index(after: to) }
        if to > i {
            text += s[i ..< to]
            i = to
            continue
        }
        let before: Character? = i > s.startIndex ? s[s.index(before: i)] : nil
        let rest = s[i...]
        if let m = try? linkRe.prefixMatch(in: rest) {
            let c = caps(m)
            let l = labelled(c[1] ?? "")
            flush()
            out.append(.link(l.text, url: c[2] ?? "", spans: l.spans))
            i = m.range.upperBound
            continue
        }
        if let m = try? fileLinkRe.prefixMatch(in: rest), let file = fileTarget(caps(m)[2] ?? "") {
            let l = labelled(caps(m)[1] ?? "")
            flush()
            out.append(.file(l.text, path: file.path, line: file.line, spans: l.spans))
            i = m.range.upperBound
            continue
        }
        if let m = try? codeRe.prefixMatch(in: rest) {
            flush()
            out.append(.code(caps(m)[1] ?? ""))
            i = m.range.upperBound
            continue
        }
        if let m = try? boldRe.prefixMatch(in: rest) {
            let c = caps(m)
            if c[1] != nil || !isWord(before) {
                flush()
                out.append(marked({ .bold($0, spans: $1) }, c[1] ?? c[2] ?? ""))
                i = m.range.upperBound
                continue
            }
        }
        if let m = try? strikeRe.prefixMatch(in: rest) {
            flush()
            out.append(marked({ .strike($0, spans: $1) }, caps(m)[1] ?? ""))
            i = m.range.upperBound
            continue
        }
        if !isWord(before), let m = try? italicRe.prefixMatch(in: rest) {
            let c = caps(m)
            flush()
            out.append(marked({ .italic($0, spans: $1) }, c[1] ?? c[2] ?? ""))
            i = m.range.upperBound
            continue
        }
        if !isWord(before), let m = try? bareRe.prefixMatch(in: rest) {
            // A bare link: what ends the sentence around it (a full stop, a closing bracket) is not part of it.
            var url = String(rest[m.range])
            while let last = url.last, ".,;:!?)]'\"".contains(last) { url.removeLast() }
            if url.count > "https://".count {
                flush()
                out.append(.link(url, url: url))
                i = s.index(i, offsetBy: url.count)
                continue
            }
        }
        text.append(s[i])
        i = s.index(after: i)
    }
    flush()
    return out
}

/// The cells of a table row: split at the bars that aren't escaped or inside `code`, the outer bars dropped.
private func splitRow(_ line: String) -> [String] {
    var s = Substring(line.trimmingCharacters(in: .whitespaces))
    if s.hasPrefix("|") { s = s.dropFirst() }
    if s.hasSuffix("|"), !s.hasSuffix("\\|") { s = s.dropLast() }
    var cells: [String] = []
    var cell = ""
    var inCode = false
    var i = s.startIndex
    while i < s.endIndex {
        let c = s[i]
        let next = s.index(after: i)
        if c == "\\", next < s.endIndex, s[next] == "|" {
            cell.append("|")
            i = s.index(after: next)
            continue
        }
        if c == "`" {
            inCode.toggle()
            cell.append(c)
        } else if c == "|", !inCode {
            cells.append(cell.trimmingCharacters(in: .whitespaces))
            cell = ""
        } else {
            cell.append(c)
        }
        i = next
    }
    cells.append(cell.trimmingCharacters(in: .whitespaces))
    return cells
}

nonisolated(unsafe) private let separatorRe = re(#"^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$"#)
nonisolated(unsafe) private let listItemRe = re(#"^(\s*)(?:([-*+])|(\d+)[.)])\s+(.*)$"#)
nonisolated(unsafe) private let fenceRe = re(#"^```\s*([\w+-]*)(?:[\s:]+([^`]*?))?\s*$"#)
nonisolated(unsafe) private let closeFenceRe = re(#"^```\s*$"#)
nonisolated(unsafe) private let headingRe = re(#"^(#{1,6})\s+(.+?)\s*#*$"#)
nonisolated(unsafe) private let ruleRe = re(#"^\s{0,3}([-*_])(?:\s*\1){2,}\s*$"#)
nonisolated(unsafe) private let taskRe = re(#"^\[([ xX])\]\s+(.*)$"#)
nonisolated(unsafe) private let quoteRe = re(#"^>\s?(.*)$"#)
nonisolated(unsafe) private let namedRe = re(#"(?:title|file|filename)=["']?([^"'\s]+)["']?"#)
nonisolated(unsafe) private let lineAtRe = re(#"^(.+?):(\d+)(?:-(\d+))?$"#)

private func whole(_ r: Regex<AnyRegexOutput>, _ s: String) -> [String?]? {
    (try? r.wholeMatch(in: s)).map(caps)
}

private func alignOf(_ cell: String) -> Align {
    if cell.hasPrefix(":"), cell.hasSuffix(":"), cell.count >= 2, cell.dropFirst().dropLast().allSatisfy({ $0 == "-" }) { return .center }
    return cell.hasSuffix("-:") ? .right : .left
}

private let bullets = ["•", "◦", "▪"]

/// How far a line is indented (a tab counts as two spaces).
private func indentOf(_ s: String) -> Int {
    s.prefix { $0 == " " || $0 == "\t" }.reduce(0) { $0 + ($1 == "\t" ? 2 : 1) }
}

public struct FenceTitle: Equatable, Sendable {
    public var title: String?
    public var start: Int?
    public var end: Int?

    public init(title: String? = nil, start: Int? = nil, end: Int? = nil) {
        self.title = title
        self.start = start
        self.end = end
    }
}

/// What a fence says after its language: `lib.rs`, `title="lib.rs"`, `lib.rs:94` (its first line is line 94), or nothing.
public func fenceTitle(_ rest: String?) -> FenceTitle {
    guard let rest, !rest.isEmpty else { return FenceTitle() }
    let named = (try? namedRe.firstMatch(in: rest)).map(caps)
    let word = named?[1] ?? rest.split(whereSeparator: \.isWhitespace).first.map(String.init) ?? ""
    guard !word.isEmpty, !word.contains(where: { "={}".contains($0) }) else { return FenceTitle() }
    if let at = whole(lineAtRe, word) {
        return FenceTitle(title: at[1], start: at[2].flatMap { Int($0) }, end: at[3].flatMap { Int($0) })
    }
    return FenceTitle(title: word)
}

public func parseMarkdown(_ source: String) -> [Block] {
    let lines = source.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
    var blocks: [Block] = []
    var para: [String] = []
    func endParagraph() {
        if !para.isEmpty { blocks.append(.paragraph(parseInline(para.joined(separator: " ")))) }
        para = []
    }
    var i = 0
    while i < lines.count {
        defer { i += 1 }
        let line = lines[i]
        let trimmed = line.trimmingCharacters(in: .whitespaces)
        if trimmed.hasPrefix("```"), let fence = whole(fenceRe, trimmed) {
            endParagraph()
            var code: [String] = []
            i += 1
            while i < lines.count, (try? closeFenceRe.wholeMatch(in: lines[i].trimmingCharacters(in: .whitespaces))) == nil {
                code.append(lines[i])
                i += 1
            }
            let t = fenceTitle(fence[2] ?? nil)
            blocks.append(.code(CodeBlock(lang: fence[1] ?? "", text: code.joined(separator: "\n"), title: t.title, start: t.start, end: t.end)))
            continue
        }
        if line.hasPrefix("#"), let h = whole(headingRe, line) {
            endParagraph()
            blocks.append(.heading(level: h[1]?.count ?? 1, spans: parseInline(h[2] ?? "")))
            continue
        }
        if (try? ruleRe.wholeMatch(in: line)) != nil {
            endParagraph()
            blocks.append(.rule)
            continue
        }
        // A table: a row, then the line of dashes under it that says which columns there are. Until that line has come (a message
        // still streaming in) it is just the text it is.
        if line.contains("|"), i + 1 < lines.count, lines[i + 1].contains("-"), (try? separatorRe.wholeMatch(in: lines[i + 1])) != nil {
            let head = splitRow(line)
            let seps = splitRow(lines[i + 1])
            if head.count == seps.count, !head.isEmpty {
                endParagraph()
                var rows: [[[Span]]] = []
                var j = i + 2
                while j < lines.count, !lines[j].trimmingCharacters(in: .whitespaces).isEmpty, lines[j].contains("|") {
                    let cells = splitRow(lines[j])
                    rows.append(head.indices.map { parseInline($0 < cells.count ? cells[$0] : "") })
                    j += 1
                }
                blocks.append(.table(TableBlock(align: seps.map(alignOf), head: head.map(parseInline), rows: rows)))
                i = j - 1
                continue
            }
        }
        if let first = whole(listItemRe, line) {
            endParagraph()
            let ordered = first[3] != nil
            var items: [[Span]] = []
            var meta: [ListMeta] = []
            let base = indentOf(first[1] ?? "")
            var at = i
            while true {
                guard let m = whole(listItemRe, lines[at]) else { break }
                let lead = m[1] ?? ""
                let depth = min(3, max(0, indentOf(lead) - base) / 2)
                var body = m[4] ?? ""
                var checked: Bool?
                if let task = whole(taskRe, body) {
                    checked = task[1] != " "
                    body = task[2] ?? ""
                }
                // What is indented under an item, and isn't an item itself, goes on with it.
                while at + 1 < lines.count, !lines[at + 1].trimmingCharacters(in: .whitespaces).isEmpty, whole(listItemRe, lines[at + 1]) == nil, indentOf(lines[at + 1]) > indentOf(lead) {
                    at += 1
                    body += " \(lines[at].trimmingCharacters(in: .whitespaces))"
                }
                items.append(parseInline(body))
                meta.append(ListMeta(depth: depth, marker: m[3].map { "\($0)." } ?? bullets[depth % bullets.count], checked: checked))
                // The next item may come after blank lines (a loose list); anything else ends the list.
                var next = at + 1
                while next < lines.count, lines[next].trimmingCharacters(in: .whitespaces).isEmpty { next += 1 }
                guard next < lines.count, let n = whole(listItemRe, lines[next]) else { break }
                let nDepth = max(0, indentOf(n[1] ?? "") - base)
                // A different kind of item at the list's own level starts another list.
                if nDepth < 2, (n[3] != nil) != ordered { break }
                at = next
            }
            blocks.append(.list(ListBlock(ordered: ordered, items: items, meta: meta)))
            i = at
            continue
        }
        if line.hasPrefix(">"), let q = whole(quoteRe, line) {
            endParagraph()
            var quoted = [q[1] ?? ""]
            while i + 1 < lines.count, lines[i + 1].hasPrefix(">") {
                i += 1
                quoted.append(whole(quoteRe, lines[i])?[1] ?? "")
            }
            blocks.append(.quote(parseInline(quoted.joined(separator: " "))))
            continue
        }
        if trimmed.isEmpty { endParagraph() } else { para.append(trimmed) }
    }
    endParagraph()
    return blocks
}

nonisolated(unsafe) private let linkDefRe = re(#"(?m)^ {0,3}\[[^\]]+\]:"#)
nonisolated(unsafe) private let opensRe = re(#"^ {0,3}(`{3,}|~{3,})"#)
nonisolated(unsafe) private let listOrIndentRe = re(#"^(?:\s|[-*+] |\d+[.)] )"#)

/// Where a message streaming in can be cut into blocks that read as the whole does (offsets in characters): at each blank line
/// outside any code fence and away from any list, so each finished block is parsed once and kept, and only the last is parsed
/// again as more arrives. None for text with a link definition, which reaches back into the blocks before it.
public func settledCuts(_ text: String) -> [Int] {
    if (try? linkDefRe.firstMatch(in: text)) != nil { return [] }
    var cuts: [Int] = []
    var fence: String?
    var at = 0
    var prev = ""
    var blank = false
    func listy(_ s: String) -> Bool { (try? listOrIndentRe.prefixMatch(in: s)) != nil }
    for line in text.components(separatedBy: "\n") {
        let opens = (try? opensRe.prefixMatch(in: line)).map { caps($0)[1] ?? "" }
        let trimmed = line.trimmingCharacters(in: .whitespaces)
        if let f = fence {
            if let o = opens, o.first == f.first, o.count >= f.count, trimmed == o { fence = nil }
        } else if trimmed.isEmpty {
            blank = true
        } else {
            if blank, !prev.isEmpty, !listy(prev), !listy(line) { cuts.append(at) }
            blank = false
            prev = line
            if let o = opens { fence = o }
        }
        at += line.count + 1
    }
    return cuts
}

/// A message's words without its marks, as the phone's Select Text sheet shows them to pick from: blocks a blank line apart,
/// a list's markers and depth kept, code as it is without its fence, a table's cells a tab apart.
public func readableText(_ markdown: String) -> String {
    parseMarkdown(markdown).compactMap { block -> String? in
        switch block {
        case let .heading(_, spans), let .paragraph(spans), let .quote(spans):
            return plainText(spans)
        case let .code(code):
            return code.text.hasSuffix("\n") ? String(code.text.dropLast()) : code.text
        case let .list(list):
            return zip(list.items, list.meta).map { spans, meta in
                String(repeating: "  ", count: meta.depth) + meta.marker + " " + plainText(spans)
            }.joined(separator: "\n")
        case let .table(table):
            return ([table.head] + table.rows).map { $0.map(plainText).joined(separator: "\t") }.joined(separator: "\n")
        case .rule:
            return nil
        }
    }.joined(separator: "\n\n")
}
