/// The message box's lists, kept as Apple Notes keeps them: text in, text out, nothing about views.
///
/// The box holds "• " for a bullet and "1. " for a number; `sentList` turns the bullets back into markdown's on the way out.
/// Every rule is keyed on what one change did (typed, pasted or deleted), never on what the text merely says, so a change the
/// rules made themselves does nothing more.

/// The two kinds of list the message box makes.
public enum ListKind: Sendable { case bullet, number }

/// What VoiceOver is told when a list starts or ends.
public enum ListAnnouncement: Equatable, Sendable { case bulleted, numbered, ended }

/// The box after a list rule: its text and where the cursor (or selection) goes, counted in characters.
public struct ListEdit: Equatable, Sendable {
    public var text: String
    public var from: Int
    public var to: Int
    public var announce: ListAnnouncement?
}

/// The start of a line that makes it a list item.
private struct Marker {
    var indent: Int
    /// "•", "-" or "*"; for a number, its "." or ")".
    var sign: Character
    var number: Int?
    /// The indent, the sign (and the number) and the space: where the item's words begin.
    var length: Int
}

private func indentOf(_ line: [Character]) -> Int { line.prefix { $0 == " " || $0 == "\t" }.count }

/// Three digits at most: "2026. " is a year, not an item.
private func markerOf(_ line: [Character]) -> Marker? {
    let indent = indentOf(line)
    let rest = line.dropFirst(indent)
    guard let first = rest.first else { return nil }
    if "•-*".contains(first) {
        guard rest.dropFirst().first == " " else { return nil }
        return Marker(indent: indent, sign: first, length: indent + 2)
    }
    let digits = rest.prefix { $0.isASCII && $0.isNumber }
    let after = rest.dropFirst(digits.count)
    guard (1 ... 3).contains(digits.count), let sign = after.first, ".)".contains(sign), after.dropFirst().first == " " else { return nil }
    return Marker(indent: indent, sign: sign, number: Int(String(digits)), length: indent + digits.count + 2)
}

private func linesOf(_ text: [Character]) -> [[Character]] {
    text.split(separator: "\n", omittingEmptySubsequences: false).map(Array.init)
}

private func joined(_ lines: [[Character]]) -> String { String(lines.joined(separator: "\n")) }

/// Which lines are a code fence or inside one: no list rule touches those.
private func codeLines(_ lines: [[Character]]) -> [Bool] {
    var inside = false
    return lines.map { line in
        guard line.drop(while: { $0 == " " }).starts(with: "```") else { return inside }
        inside.toggle()
        return true
    }
}

/// A box that is a terminal line or a slash command: its words are not prose.
private func isCommand(_ text: String) -> Bool { text.first == "!" || text.first == "/" }

/// Where a character offset falls: its line, and how far along it.
private func place(_ offset: Int, in lines: [[Character]]) -> (line: Int, column: Int) {
    var left = offset
    for (i, line) in lines.enumerated() {
        if left <= line.count || i == lines.count - 1 { return (i, min(left, line.count)) }
        left -= line.count + 1
    }
    return (0, 0)
}

private func offset(_ line: Int, _ column: Int, in lines: [[Character]]) -> Int {
    lines.prefix(line).reduce(0) { $0 + $1.count + 1 } + column
}

/// The numbered lists: each a run of numbered lines at one indent (what is indented under them goes with them).
private func numberRuns(_ lines: [[Character]]) -> [[Int]] {
    let code = codeLines(lines)
    var runs: [[Int]] = []
    var open: [Int: [Int]] = [:]
    func close(from indent: Int) {
        for key in open.keys.filter({ $0 >= indent }).sorted() {
            runs.append(open.removeValue(forKey: key) ?? [])
        }
    }
    for (i, line) in lines.enumerated() {
        let marker = code[i] ? nil : markerOf(line)
        if let marker, marker.number != nil {
            close(from: marker.indent + 1)
            open[marker.indent, default: []].append(i)
        } else {
            let blank = line.allSatisfy(\.isWhitespace)
            close(from: blank || code[i] ? 0 : indentOf(line))
        }
    }
    close(from: 0)
    return runs
}

/// A numbered run is a list when it starts at 1.
private func isList(_ run: [Int], _ lines: [[Character]]) -> Bool {
    run.first.flatMap { markerOf(lines[$0])?.number } == 1
}

private func inList(_ line: Int, _ lines: [[Character]]) -> Bool {
    numberRuns(lines).contains { $0.contains(line) && isList($0, lines) }
}

/// Numbers every list 1, 2, 3: those that start at 1, and those holding a line that was in a list before this change (its
/// first item deleted, or cut in two). Other numbers are the person's own. `positions` follow their lines' markers.
private func renumber(_ lines: inout [[Character]], were: Set<[Character]>, positions: inout [(line: Int, column: Int)]) {
    for run in numberRuns(lines) where isList(run, lines) || run.contains(where: { were.contains(lines[$0]) }) {
        for (n, i) in run.enumerated() {
            guard let marker = markerOf(lines[i]) else { continue }
            let number = Array(String(n + 1))
            let old = marker.length - marker.indent - 2
            lines[i].replaceSubrange(marker.indent ..< marker.indent + old, with: number)
            for p in positions.indices where positions[p].line == i && positions[p].column > marker.indent {
                positions[p].column = max(marker.indent, positions[p].column + number.count - old)
            }
        }
    }
}

/// The lines that are in a list, as they read.
private func listLines(_ lines: [[Character]]) -> Set<[Character]> {
    Set(numberRuns(lines).filter { isList($0, lines) }.flatMap { $0.map { lines[$0] } })
}

/// The one stretch a change replaced: at `at`, `removed` became `inserted`. Where the same characters repeat, the cursor
/// says which of the places it was.
private func difference(_ old: [Character], _ new: [Character], caret: Int?) -> (at: Int, removed: [Character], inserted: [Character]) {
    var start = 0
    while start < old.count, start < new.count, old[start] == new[start] { start += 1 }
    var end = 0
    while end < old.count - start, end < new.count - start, old[old.count - 1 - end] == new[new.count - 1 - end] { end += 1 }
    var oldEnd = old.count - end, newEnd = new.count - end
    if let caret {
        while start > 0, newEnd > caret {
            // A stretch added (or taken) can stand one place earlier when what is before it repeats at its end.
            let slides = start == oldEnd ? new[start - 1] == new[newEnd - 1] : start == newEnd && old[start - 1] == old[oldEnd - 1]
            guard slides else { break }
            start -= 1
            oldEnd -= 1
            newEnd -= 1
        }
    }
    return (start, Array(old[start ..< oldEnd]), Array(new[start ..< newEnd]))
}

/// What a change to the box (typed, pasted or deleted) becomes where lists are concerned; nil: leave it as it is.
public func listTyping(old: String, new: String, caret: Int?) -> ListEdit? {
    guard old != new, !isCommand(new) else { return nil }
    let before = Array(old), after = Array(new)
    let change = difference(before, after, caret: caret)
    let were = listLines(linesOf(before))
    var lines = linesOf(after)
    let code = codeLines(lines)
    var cursor = place(min(caret ?? change.at + change.inserted.count, after.count), in: lines)
    var announce: ListAnnouncement?

    // "- " or "* " typed (or pasted) at a line's start becomes a bullet; "1. " is one already, and is only announced.
    for p in change.at ..< change.at + change.inserted.count where after[p] == " " {
        let (i, column) = place(p, in: lines)
        guard !code[i], let marker = markerOf(lines[i]), marker.length == column + 1 else { continue }
        let above = i > 0 ? markerOf(lines[i - 1]) : nil
        if marker.number == nil {
            guard marker.sign != "•" else { continue }
            lines[i][marker.indent] = "•"
            if above == nil || above?.number != nil { announce = .bulleted }
        } else if above?.number == nil, inList(i, lines) {
            announce = .numbered
        }
    }

    // Return: the next item, or the end of the list on an empty one. The keyboard may correct the last word in the same change.
    let isReturn = change.inserted == ["\n"]
        || (change.inserted.last == "\n" && !change.removed.isEmpty && !change.inserted.dropLast().contains { $0 == "\n" || $0 == " " })
    if isReturn {
        let i = place(change.at + change.inserted.count - 1, in: lines).line
        if !code[i], i + 1 < lines.count, let marker = markerOf(lines[i]), marker.number == nil || inList(i, lines) {
            let empty = lines[i].dropFirst(marker.length).allSatisfy(\.isWhitespace)
            if empty, lines[i + 1].allSatisfy(\.isWhitespace) {
                lines[i] = []
                lines.remove(at: i + 1)
                cursor = (i, 0)
                announce = .ended
            } else {
                let sign = marker.number.map { Array("\($0 + 1)\(marker.sign) ") } ?? [marker.sign, " "]
                let next = Array(lines[i].prefix(marker.indent)) + sign
                lines[i + 1] = next + lines[i + 1]
                cursor = (i + 1, next.count)
            }
        }
    }

    // Backspace right after a marker takes the marker, not the line break before it.
    if change.inserted.isEmpty, change.removed == [" "] {
        let was = linesOf(before)
        let (i, column) = place(change.at, in: was)
        if !codeLines(was)[i], let marker = markerOf(was[i]), marker.length == column + 1 {
            lines[i] = Array(was[i].dropFirst(marker.length))
            cursor = (i, 0)
            announce = .ended
        }
    }

    var positions = [cursor]
    renumber(&lines, were: were, positions: &positions)
    let text = joined(lines)
    guard text != new || announce != nil else { return nil }
    let at = offset(positions[0].line, positions[0].column, in: lines)
    return ListEdit(text: text, from: at, to: at, announce: announce)
}

/// The "+" menu's Bulleted list and Numbered list, on every line the selection touches. The same choice on lines that all
/// have it takes the markers off; the other one switches them.
public func listToggle(text: String, from: Int, to: Int, kind: ListKind) -> ListEdit {
    var lines = linesOf(Array(text))
    let were = listLines(lines)
    let code = codeLines(lines)
    var positions = [place(from, in: lines), place(to, in: lines)]
    let first = positions[0].line
    // A selection that ends at a line's start doesn't take that line.
    let last = max(first, to > from && positions[1].column == 0 ? positions[1].line - 1 : positions[1].line)
    let touched = (first ... last).filter { !code[$0] && (first == last || !lines[$0].allSatisfy(\.isWhitespace)) }
    guard !touched.isEmpty else { return ListEdit(text: text, from: from, to: to) }
    let off = touched.allSatisfy { markerOf(lines[$0]).map { ($0.number != nil) == (kind == .number) } ?? false }
    var number = 1
    if kind == .number, first > 0, let above = markerOf(lines[first - 1]), let n = above.number, inList(first - 1, lines) { number = n + 1 }
    var previous = touched[0]
    for i in touched {
        let marker = markerOf(lines[i])
        let indent = marker?.indent ?? indentOf(lines[i])
        let had = marker?.length ?? indent
        // Lists a blank line apart each start over.
        if (previous ..< i).contains(where: { lines[$0].allSatisfy(\.isWhitespace) }) { number = 1 }
        previous = i
        let sign = off ? [] : kind == .bullet ? Array("• ") : Array("\(number). ")
        number += 1
        lines[i].replaceSubrange(indent ..< had, with: sign)
        let has = indent + sign.count
        for p in positions.indices where positions[p].line == i {
            positions[p].column = positions[p].column <= had ? has : positions[p].column + has - had
        }
    }
    renumber(&lines, were: were, positions: &positions)
    return ListEdit(
        text: joined(lines), from: offset(positions[0].line, positions[0].column, in: lines),
        to: offset(positions[1].line, positions[1].column, in: lines),
        announce: off ? .ended : kind == .bullet ? .bulleted : .numbered
    )
}

/// The box's words as they are sent: its bullets as markdown's, and no empty item left at the end.
public func sentList(_ text: String) -> String {
    guard !isCommand(text) else { return text }
    var lines = linesOf(Array(text))
    let code = codeLines(lines)
    var end = lines.count
    var dropped = false
    while end > 0, !code[end - 1] {
        let line = lines[end - 1]
        if let marker = markerOf(line), line.dropFirst(marker.length).allSatisfy(\.isWhitespace) {
            dropped = true
        } else if !line.allSatisfy(\.isWhitespace) {
            break
        }
        end -= 1
    }
    for i in lines.indices where !code[i] {
        if let marker = markerOf(lines[i]), marker.sign == "•" { lines[i][marker.indent] = "-" }
    }
    return joined(Array(lines.prefix(dropped ? end : lines.count)))
}

// MARK: - Your own bubble

/// A line of a message you sent, as your own bubble draws it: words as typed, or an item of a list.
public enum BubbleLine: Equatable, Sendable {
    case words(String)
    /// `marker` is drawn; `indent` and `typed` are what was written before the item\x27s words, so copying gives them back.
    case item(marker: String, words: String, indent: String, typed: String, depth: Int)
}

/// The lines of a message that holds a list; nil when it holds none (and is drawn as plain words).
public func bubbleLines(_ text: String) -> [BubbleLine]? {
    let lines = linesOf(Array(text.replacingOccurrences(of: "\r\n", with: "\n")))
    let code = codeLines(lines)
    /// The number each depth of numbered list is at, so one that goes on after some words is still a list.
    var at: [Int: Int] = [:]
    var found = false
    let out: [BubbleLine] = lines.enumerated().map { i, line in
        let words = BubbleLine.words(String(line))
        guard !code[i], let marker = markerOf(line), !isRule(line) else { return words }
        let content = String(line.dropFirst(marker.length))
        guard content.contains(where: { !$0.isWhitespace }) else { return words }
        if let number = marker.number {
            guard number == 1 || at[marker.indent].map({ number == $0 + 1 }) == true else { return words }
            at[marker.indent] = number
        }
        found = true
        let depth = min(marker.indent / 2, 3)
        let typed = String(line[marker.indent ..< marker.length - 1])
        return .item(
            marker: marker.number == nil ? drawnBullets[min(depth, drawnBullets.count - 1)] : typed,
            words: content, indent: String(line.prefix(marker.indent)), typed: typed, depth: depth
        )
    }
    return found ? out : nil
}

private let drawnBullets = ["•", "◦", "▪"]

/// "* * *" and "- - -" are a line across, not an item.
private func isRule(_ line: [Character]) -> Bool {
    let marks = line.filter { !$0.isWhitespace }
    return marks.count >= 3 && "-*".contains(marks[0]) && marks.allSatisfy { $0 == marks[0] }
}

/// Whether a message is too long for the chat and is cut to its first lines. One holding a list is allowed to be longer,
/// as a list you wrote in the box runs to many short lines.
public func isLongMessage(_ text: String) -> Bool {
    // This long, a list or not; answered first, so a huge paste is not read line by line each time it is drawn.
    if text.count >= 1500 { return true }
    guard bubbleLines(text) != nil else { return isLong(text) }
    return text.split(separator: "\n", omittingEmptySubsequences: false).count >= 30
}
