import Foundation
import LanternProtocol

// The change a file prompt asks to make, as a diff to read before approving: an Edit's old and new text, a MultiEdit's list, a
// Write's contents. Claude's input is untrusted, so every read is checked, text is capped, and a character that can't be seen is
// shown as its code instead of being drawn (a diff must not read one way and write another). (diffPreview.ts)

public struct PreviewLine: Equatable, Hashable, Sendable {
    public enum Sign: String, Sendable { case add = "+", del = "-", same = " " }
    public var sign: Sign
    public var text: String
}

public struct PreviewBlock: Equatable, Hashable, Sendable {
    /// "Edit 2 of 3" for one of several, else nil.
    public var title: String?
    public var lines: [PreviewLine]
}

public struct DiffPreview: Equatable, Hashable, Sendable {
    public enum Kind: Sendable { case change, new }
    /// Whole new text (a Write) rather than a change to what is there.
    public var kind: Kind
    public var blocks: [PreviewBlock]
    public var added: Int
    public var removed: Int
    /// Lines left out to keep the phone's screen readable (the counts above still cover them).
    public var hidden: Int
    /// Not the whole change: the Mac cut a long text short, or an edit could not be read.
    public var partial: Bool
    /// An edit that replaces every place its text appears: what is drawn is one of them, and the counts are for one.
    public var replaceAll: Bool
}

/// How many lines are drawn in all, how many edits of a MultiEdit, how long one line may be, and how much of an input is read.
public let previewMaxLines = 120
public let previewMaxEdits = 12
public let previewMaxLineChars = 400
private let maxInputChars = 200_000
/// What the Mac puts at the end of a text it cut short (`protocol::CUT`).
public let previewCut = "\n" + cutWords
/// Lines of what an edit did not touch kept around it, for the eye to find its place.
private let context = 2
/// How many lines a prompt inside the chat shows of a change, before it asks to be opened.
public let previewInlineLines = 8

private func text(_ v: JSONValue?) -> String? { v.string.map { String($0.prefix(maxInputChars)) } }
private func isCut(_ s: String) -> Bool { s.hasSuffix(previewCut) }
private func uncut(_ s: String) -> String { isCut(s) ? String(s.dropLast(previewCut.count)) : s }
private func tooLong(_ s: String) -> Bool { s.count >= maxInputChars }

// What can't be seen, or turns the text around it, as code point ranges: shown as its code. A tab and a line break are plain.
private let unseen: [ClosedRange<UInt32>] = [
    0x00 ... 0x08, 0x0B ... 0x1F, 0x7F ... 0x9F, 0xAD ... 0xAD, 0x61C ... 0x61C, 0x180E ... 0x180E, 0x200B ... 0x200F,
    0x2028 ... 0x202E, 0x2060 ... 0x2064, 0x2066 ... 0x206F, 0xFEFF ... 0xFEFF,
]

private func showUnseen(_ s: String) -> String {
    var out = ""
    for u in s.unicodeScalars {
        if unseen.contains(where: { $0.contains(u.value) }) {
            let hex = String(u.value, radix: 16, uppercase: true)
            out += "⟦U+\(String(repeating: "0", count: max(0, 4 - hex.count)))\(hex)⟧"
        } else {
            out.unicodeScalars.append(u)
        }
    }
    return out
}

private func lineOf(_ sign: PreviewLine.Sign, _ raw: Substring) -> PreviewLine {
    PreviewLine(sign: sign, text: showUnseen(raw.count > previewMaxLineChars ? raw.prefix(previewMaxLineChars) + "…" : String(raw)))
}

private func splitLines(_ s: String) -> [Substring] {
    if s.isEmpty { return [] }
    var t = s.replacingOccurrences(of: "\r\n", with: "\n")
    if t.hasSuffix("\n") { t.removeLast() }
    return t.split(separator: "\n", omittingEmptySubsequences: false)
}

/// One replacement: the lines both share at the start and end as context, the rest as removed then added.
public func editBlock(_ oldText: String, _ newText: String, title: String? = nil) -> (block: PreviewBlock, added: Int, removed: Int) {
    let before = splitLines(oldText)
    let after = splitLines(newText)
    var head = 0
    while head < before.count, head < after.count, before[head] == after[head] { head += 1 }
    var tail = 0
    while tail < before.count - head, tail < after.count - head, before[before.count - 1 - tail] == after[after.count - 1 - tail] { tail += 1 }
    let removed = before[head ..< before.count - tail]
    let added = after[head ..< after.count - tail]
    let lines = before[max(0, head - context) ..< head].map { lineOf(.same, $0) }
        + removed.map { lineOf(.del, $0) }
        + added.map { lineOf(.add, $0) }
        + before[(before.count - tail) ..< min(before.count, before.count - tail + context)].map { lineOf(.same, $0) }
    return (PreviewBlock(title: title, lines: lines), added.count, removed.count)
}

/// Keeps the first `previewMaxLines` lines across the blocks, and says how many were left out.
private func capped(_ kind: DiffPreview.Kind, _ parts: [(block: PreviewBlock, added: Int, removed: Int)], partial: Bool, replaceAll: Bool = false) -> DiffPreview {
    var room = previewMaxLines
    var hidden = 0
    var blocks: [PreviewBlock] = []
    for p in parts {
        let take = Array(p.block.lines.prefix(max(0, room)))
        room -= take.count
        hidden += p.block.lines.count - take.count
        if !take.isEmpty { blocks.append(PreviewBlock(title: p.block.title, lines: take)) }
    }
    return DiffPreview(kind: kind, blocks: blocks, added: parts.reduce(0) { $0 + $1.added }, removed: parts.reduce(0) { $0 + $1.removed },
                       hidden: hidden, partial: partial, replaceAll: replaceAll)
}

/// The diff a prompt for `toolName` with `input` asks to make; nil when it is not a file change (or says nothing to show).
public func diffPreviewOf(_ toolName: String, _ input: JSONValue?) -> DiffPreview? {
    switch toolName {
    case "Edit":
        guard let a = text(input["old_string"]), let b = text(input["new_string"]) else { return nil }
        let partial = isCut(a) || isCut(b) || tooLong(a) || tooLong(b)
        // Two texts cut at the same place can look equal while the rest differs: that is still a change, shown as partial.
        if a == b, !partial { return nil }
        return capped(.change, [editBlock(uncut(a), uncut(b))], partial: partial, replaceAll: input["replace_all"].isTrue)
    case "MultiEdit":
        guard case let .array(list)? = input["edits"] else { return nil }
        var partial = list.count > previewMaxEdits
        var replaceAll = false
        let of = list.count > previewMaxEdits ? "\(previewMaxEdits)+" : "\(list.count)"
        var edits: [(block: PreviewBlock, added: Int, removed: Int)] = []
        for (n, e) in list.prefix(previewMaxEdits).enumerated() {
            // An edit that can't be read is a change the phone can't show.
            guard let a = text(e["old_string"]), let b = text(e["new_string"]) else {
                partial = true
                continue
            }
            if e["replace_all"].isTrue { replaceAll = true }
            if isCut(a) || isCut(b) || tooLong(a) || tooLong(b) {
                partial = true
            } else if a == b {
                continue
            }
            edits.append(editBlock(uncut(a), uncut(b), title: list.count > 1 ? "Edit \(n + 1) of \(of)" : nil))
        }
        return edits.isEmpty && !partial ? nil : capped(.change, edits, partial: partial, replaceAll: replaceAll)
    case "Write", "NotebookEdit":
        guard let body = text(input[toolName == "Write" ? "content" : "new_source"]), !body.isEmpty else { return nil }
        let lines = splitLines(uncut(body)).map { lineOf(.add, $0) }
        return capped(.new, [(PreviewBlock(title: nil, lines: lines), lines.count, 0)], partial: isCut(body) || tooLong(body))
    default:
        return nil
    }
}

/// "+12 −3" for a chip.
public func countsOf(_ d: DiffPreview) -> String {
    [d.added > 0 ? "+\(d.added)" : "", d.removed > 0 ? "−\(d.removed)" : ""].filter { !$0.isEmpty }.joined(separator: " ")
}

/// Whether the whole change can be read inside the chat, so swiping to allow it there is allowing what was seen: nothing cut or
/// left out, no "everywhere it appears", and short enough to be drawn in full.
public func fitsInline(_ d: DiffPreview) -> Bool {
    !d.partial && !d.replaceAll && d.hidden == 0 && d.blocks.reduce(0) { $0 + $1.lines.count } <= previewInlineLines
}
