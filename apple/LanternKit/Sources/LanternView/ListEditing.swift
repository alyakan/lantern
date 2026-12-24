import Foundation

/// The message box's lists, kept as Apple Notes keeps them: text in, text out, nothing about views.
///
/// The box holds "• " for a bullet and "1. " for a number; `sentList` turns the bullets back into markdown's on the way out.
/// Every rule is keyed on what one change did (typed, pasted or deleted), never on what the text merely says, so a change the
/// rules made themselves does nothing more.
///
/// What is sent is what the person typed or pasted. The only text written here is the marker they just asked for, and the
/// numbers of the one list they are editing.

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
    /// The space after the sign: `markerSpace` when the box wrote the marker.
    var space: Character
}

/// The space in a marker the box wrote: it looks like any other, and tells what the box wrote from what was typed or pasted
/// (a pasted "• item" must go out as it came).
private let markerSpace: Character = "\u{2004}"

private func isMarkerSpace(_ c: Character?) -> Bool { c == " " || c == markerSpace }

private func indentOf(_ line: [Character]) -> Int { line.prefix { $0 == " " || $0 == "\t" }.count }

/// Three digits at most: "2026. " is a year, not an item.
private func markerOf(_ line: [Character]) -> Marker? {
    let indent = indentOf(line)
    let rest = line.dropFirst(indent)
    guard let first = rest.first else { return nil }
    if "•-*".contains(first) {
        guard let space = rest.dropFirst().first, isMarkerSpace(space) else { return nil }
        return Marker(indent: indent, sign: first, length: indent + 2, space: space)
    }
    let digits = rest.prefix { $0.isASCII && $0.isNumber }
    let after = rest.dropFirst(digits.count)
    guard (1 ... 3).contains(digits.count), let sign = after.first, ".)".contains(sign), let space = after.dropFirst().first,
          isMarkerSpace(space) else { return nil }
    return Marker(indent: indent, sign: sign, number: Int(String(digits)), length: indent + digits.count + 2, space: space)
}

private func linesOf(_ text: [Character]) -> [[Character]] {
    text.split(separator: "\n", omittingEmptySubsequences: false).map(Array.init)
}

private func joined(_ lines: [[Character]]) -> String { String(lines.joined(separator: "\n")) }

/// How far in a line's words start, a tab reaching the next fourth column.
private func columns(_ line: [Character]) -> Int {
    line.prefix { $0 == " " || $0 == "\t" }.reduce(0) { $1 == "\t" ? ($0 / 4 + 1) * 4 : $0 + 1 }
}

/// Which lines are code, so no list rule touches them: a fence (of backticks or tildes) and what it holds up to one of its own
/// kind at least as long, and a line indented four or more that isn't under a list item.
private func codeLines(_ lines: [[Character]]) -> [Bool] {
    var fence: (mark: Character, count: Int, indent: Int)?
    var underItem = false
    return lines.map { line in
        let indent = columns(line)
        let rest = line.drop { $0 == " " || $0 == "\t" }
        let run = rest.prefix { $0 == rest.first }.count
        if let open = fence {
            if rest.first == open.mark, run >= open.count, indent <= open.indent + 3, rest.dropFirst(run).allSatisfy(\.isWhitespace) { fence = nil }
            return true
        }
        guard let first = rest.first else { return false }
        // An inline span that opens a line ("```x``` is") is not a fence.
        if "`~".contains(first), run >= 3, indent <= 3 || underItem, !(first == "`" && rest.dropFirst(run).contains("`")) {
            fence = (first, run, indent)
            return true
        }
        if indent >= 4, !underItem { return true }
        if markerOf(line) != nil {
            underItem = true
        } else if indent == 0 {
            underItem = false
        }
        return false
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

/// What a line of the box was before a change: the numbered runs of the old text it comes from, and whether the change
/// wrote on it.
private struct Origin {
    var runs: Set<Int> = []
    var edited = false
}

/// The old text's numbered runs: which each line is in, and which are lists counted 1, 2, 3 (the only ones ever renumbered).
private func oldRuns(_ lines: [[Character]]) -> (of: [Set<Int>], counted: Set<Int>) {
    var of = [Set<Int>](repeating: [], count: lines.count)
    var counted: Set<Int> = []
    for (r, run) in numberRuns(lines).enumerated() {
        for i in run { of[i] = [r] }
        if run.enumerated().allSatisfy({ n, i in markerOf(lines[i])?.number == n + 1 }) { counted.insert(r) }
    }
    return (of, counted)
}

/// Counts 1, 2, 3 again in the list this change is in: its lines that were counted so before, and what joined them.
/// `hit` are the old runs the change reached. `positions` follow their lines' markers.
private func renumber(_ lines: inout [[Character]], origins: [Origin], counted: Set<Int>, hit: Set<Int>, positions: inout [(line: Int, column: Int)]) {
    for run in numberRuns(lines) {
        let from = run.reduce(into: Set<Int>()) { $0.formUnion(origins[$1].runs) }
        guard !from.isEmpty, from.isSubset(of: counted), !from.isDisjoint(with: hit) || run.contains(where: { origins[$0].edited }) else { continue }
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

/// What a line is to a list: how deep, and numbered or not. A change that leaves it the same neither adds nor takes an item.
private func shape(_ line: [Character]) -> [Int] {
    markerOf(line).map { [$0.indent, $0.number == nil ? 0 : 1] } ?? []
}

/// The one stretch a change replaced: at `at`, `removed` became `inserted`. Where the same characters repeat, the cursor
/// says which of the places it was.
private func difference(_ old: [Character], _ new: [Character], caret: Int?) -> (at: Int, removed: [Character], inserted: [Character]) {
    var start = 0
    while start < old.count, start < new.count, old[start] == new[start] { start += 1 }
    var end = 0
    while end < old.count - start, end < new.count - start, old[old.count - 1 - end] == new[new.count - 1 - end] { end += 1 }
    var oldEnd = old.count - end, newEnd = new.count - end
    let latest = (start, oldEnd, newEnd)
    if let caret {
        while start > 0, newEnd > caret {
            // A stretch added (or taken) can stand one place earlier when what is before it repeats at its end.
            let slides = start == oldEnd ? new[start - 1] == new[newEnd - 1] : start == newEnd && old[start - 1] == old[oldEnd - 1]
            guard slides else { break }
            start -= 1
            oldEnd -= 1
            newEnd -= 1
        }
        // A caret the change can't have left behind (the field's from before it) says nothing about which place it was.
        if newEnd > caret { (start, oldEnd, newEnd) = latest }
    }
    return (start, Array(old[start ..< oldEnd]), Array(new[start ..< newEnd]))
}

/// What a change to the box (typed, pasted or deleted) becomes where lists are concerned; nil: leave it as it is.
public func listTyping(old: String, new: String, caret: Int?) -> ListEdit? {
    guard old != new, !isCommand(new) else { return nil }
    let before = Array(old), after = Array(new)
    let change = difference(before, after, caret: caret)
    let was = linesOf(before)
    var lines = linesOf(after)
    let code = codeLines(lines)
    // The field may still hold the cursor from before the change: one that is short of what was just put in is not believed.
    let end = change.at + change.inserted.count
    var cursor = place(min(change.inserted.isEmpty ? change.at : max(caret ?? end, end), after.count), in: lines)
    var announce: ListAnnouncement?

    // The lines the change reached, in the old text and in the new, and where each new line comes from.
    let first = place(change.at, in: was).line
    let lastWas = place(change.at + change.removed.count, in: was).line
    let lastNow = place(end, in: lines).line
    let runs = oldRuns(was)
    let hit = (first ... lastWas).reduce(into: Set<Int>()) { $0.formUnion(runs.of[$1]) }
    var origins = lines.indices.map { i in
        if i < first { return Origin(runs: runs.of[i]) }
        if i > lastNow { return Origin(runs: runs.of[i - lastNow + lastWas]) }
        return Origin(runs: hit, edited: true)
    }
    // An item added or taken, not a number or a word changed by hand.
    let restructured = change.inserted.contains("\n") || change.removed.contains("\n") || shape(was[first]) != shape(lines[first])

    // "- " or "* " typed at a line's start becomes a bullet; "1. " is one already, and is only announced. A space typed by
    // hand only: a pasted line keeps its own marker.
    if change.removed.isEmpty, change.inserted == [" "] {
        let (i, column) = place(change.at, in: lines)
        if !code[i], let marker = markerOf(lines[i]), marker.length == column + 1 {
            let above = i > 0 ? markerOf(lines[i - 1]) : nil
            if marker.number == nil {
                if marker.sign != "•" {
                    lines[i][marker.indent] = "•"
                    lines[i][marker.indent + 1] = markerSpace
                    if above == nil || above?.number != nil { announce = .bulleted }
                }
            } else if above?.number == nil, inList(i, lines) {
                announce = .numbered
            }
        }
    }

    // Return: the next item, or the end of the list on an empty one. The keyboard may correct the last word in the same change.
    let isReturn = change.inserted == ["\n"]
        || (change.inserted.last == "\n" && !change.removed.isEmpty && !change.inserted.dropLast().contains { $0 == "\n" || $0 == " " })
    if isReturn {
        let i = place(end - 1, in: lines).line
        if !code[i], i + 1 < lines.count, let marker = markerOf(lines[i]), marker.number == nil || inList(i, lines) {
            let empty = lines[i].dropFirst(marker.length).allSatisfy(\.isWhitespace)
            if empty, lines[i + 1].allSatisfy(\.isWhitespace) {
                lines[i] = []
                lines.remove(at: i + 1)
                origins.remove(at: i + 1)
                cursor = (i, 0)
                announce = .ended
            } else {
                // A pasted "• " list goes on as it was pasted.
                let space = marker.sign == "•" ? marker.space : markerSpace
                let sign = (marker.number.map { Array("\($0 + 1)\(marker.sign)") } ?? [marker.sign]) + [space]
                let next = Array(lines[i].prefix(marker.indent)) + sign
                lines[i + 1] = next + lines[i + 1]
                cursor = (i + 1, next.count)
            }
        }
    }

    // Backspace right after a marker takes the marker, not the line break before it.
    if change.inserted.isEmpty, change.removed.count == 1, isMarkerSpace(change.removed.first) {
        let (i, column) = place(change.at, in: was)
        if !codeLines(was)[i], let marker = markerOf(was[i]), marker.length == column + 1 {
            lines[i] = Array(was[i].dropFirst(marker.length))
            cursor = (i, 0)
            announce = .ended
        }
    }

    var positions = [cursor]
    if restructured { renumber(&lines, origins: origins, counted: runs.counted, hit: hit, positions: &positions) }
    let text = joined(lines)
    guard text != new || announce != nil else { return nil }
    let at = offset(positions[0].line, positions[0].column, in: lines)
    return ListEdit(text: text, from: at, to: at, announce: announce)
}

/// The "+" menu's choice on what the message box holds: the selection's lines, or the last one where there is no cursor
/// (a box never tapped). Nil while a keyboard is still composing, as typing and Return leave the text alone then too.
public func listMenuEdit(text: String, selection: NSRange?, kind: ListKind, composing: Bool) -> ListEdit? {
    guard !composing else { return nil }
    let at = selection.flatMap { characterRange($0, in: text) } ?? (text.count, text.count)
    return listToggle(text: text, from: at.0, to: at.1, kind: kind)
}

/// The "+" menu's Bulleted list and Numbered list, on every line the selection touches. The same choice on lines that all
/// have it takes the markers off; the other one switches them.
public func listToggle(text: String, from: Int, to: Int, kind: ListKind) -> ListEdit {
    var lines = linesOf(Array(text))
    let runs = oldRuns(lines)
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
        let sign = off ? [] : (kind == .bullet ? Array("•") : Array("\(number).")) + [markerSpace]
        number += 1
        lines[i].replaceSubrange(indent ..< had, with: sign)
        let has = indent + sign.count
        for p in positions.indices where positions[p].line == i {
            positions[p].column = positions[p].column <= had ? has : positions[p].column + has - had
        }
    }
    let hit = touched.reduce(into: Set<Int>()) { $0.formUnion(runs.of[$1]) }
    let origins = lines.indices.map { Origin(runs: runs.of[$0], edited: touched.contains($0)) }
    renumber(&lines, origins: origins, counted: runs.counted, hit: hit, positions: &positions)
    return ListEdit(
        text: joined(lines), from: offset(positions[0].line, positions[0].column, in: lines),
        to: offset(positions[1].line, positions[1].column, in: lines),
        announce: off ? .ended : kind == .bullet ? .bulleted : .numbered
    )
}

/// The box's words as they are sent: the markers it wrote as markdown's, and none of its empty items left at the end.
/// What was typed or pasted goes out as it is. The box's own space never goes out: not from code, a command or a
/// terminal line either, where its bullet stays a bullet.
public func sentList(_ text: String) -> String {
    var lines = linesOf(Array(text))
    let command = isCommand(text)
    let code = codeLines(lines)
    var end = lines.count
    var dropped = false
    while !command, end > 0, !code[end - 1] {
        let line = lines[end - 1]
        if let marker = markerOf(line), line.dropFirst(marker.length).allSatisfy(\.isWhitespace), wrote(marker, at: end - 1, in: lines) {
            dropped = true
        } else if !line.allSatisfy(\.isWhitespace) {
            break
        }
        end -= 1
    }
    return joined(ownMarkers(Array(lines.prefix(dropped ? end : lines.count)), command: command, code: code))
}

/// The lines with every marker the box wrote as markdown's: "- " for a bullet (not in code, or a command), a plain space.
private func ownMarkers(_ lines: [[Character]], command: Bool, code: [Bool]) -> [[Character]] {
    var lines = lines
    for i in lines.indices {
        guard let marker = markerOf(lines[i]), marker.space == markerSpace else { continue }
        if marker.sign == "•", !command, !code[i] { lines[i][marker.indent] = "-" }
        lines[i][marker.length - 1] = " "
    }
    return lines
}

/// What goes to the Mac: the box's words as `sentList` has them, and the pastes held above it as they were pasted (a card
/// cut from the box keeps none of the box's own markers, and nothing else of it changes, an empty last item included).
public func outgoingMessage(text: String, held: [String], command: Bool) -> String {
    let words = sentList(text)
    if command || held.isEmpty { return words }
    let pasted = held.map { card in
        let lines = linesOf(Array(card))
        return joined(ownMarkers(lines, command: isCommand(card), code: codeLines(lines)))
    }
    return messageWith(held: pasted, text: words)
}

/// Whether the box wrote this marker: it has the box's space, or it goes on a pasted "• " list.
private func wrote(_ marker: Marker, at i: Int, in lines: [[Character]]) -> Bool {
    if marker.space == markerSpace { return true }
    guard marker.sign == "•", i > 0, let above = markerOf(lines[i - 1]) else { return false }
    return above.sign == "•"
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
    // A run of two or more counting up is a list wherever it starts.
    let counting = Set(numberRuns(lines).filter { run in
        run.count >= 2 && zip(run, run.dropFirst()).allSatisfy { markerOf(lines[$1])?.number == (markerOf(lines[$0])?.number ?? 0) + 1 }
    }.joined())
    var found = false
    let out: [BubbleLine] = lines.enumerated().map { i, line in
        let words = BubbleLine.words(String(line))
        guard !code[i], let marker = markerOf(line), !isRule(line) else { return words }
        let content = String(line.dropFirst(marker.length))
        guard content.contains(where: { !$0.isWhitespace }) else { return words }
        if let number = marker.number {
            guard number == 1 || counting.contains(i) || at[marker.indent].map({ number == $0 + 1 }) == true else { return words }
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

/// What one change to the box becomes.
public enum BoxChange: Equatable, Sendable {
    /// A long paste, taken out to be held as a card; `rest` is what stays.
    case held(pasted: String, rest: String)
    case list(ListEdit)
    case nothing
}

/// Return, asked of the box before the field acts on the key: what a list line makes of it (the selection replaced by the
/// next item, or an empty item ending its list), from the field's own text and selection. Nil: the key keeps its own meaning.
public func listReturn(text: String, selection: NSRange) -> ListEdit? {
    guard let at = characterRange(selection, in: text) else { return nil }
    var next = text
    let from = next.index(next.startIndex, offsetBy: at.from), to = next.index(next.startIndex, offsetBy: at.to)
    next.replaceSubrange(from ..< to, with: "\n")
    return listTyping(old: text, new: next, caret: at.from + 1)
}

/// What a change to the box becomes. `ours`: the change is what a list rule, a held paste or sending itself just wrote, so
/// nothing more is done with it (a renumbered list is a long stretch changed at once, and is no paste). Then a long paste
/// is taken out; else the list rules, unless dictation or a keyboard still composing (Japanese, Chinese) wrote it.
public func boxChange(
    old: String, new: String, ours: Bool, focused: Bool, terminal: Bool, listening: Bool, dictated: Bool, composing: @autoclosure () -> Bool, caret: Int?
) -> BoxChange {
    guard !ours, focused else { return .nothing }
    if !terminal, !listening, let part = pastedPart(old, new) { return .held(pasted: part.pasted, rest: part.rest) }
    guard !dictated, !composing(), let edit = listTyping(old: old, new: new, caret: caret) else { return .nothing }
    return .list(edit)
}

// MARK: - The field

/// A selection as the field counts it (UTF-16 units), in characters; nil when it isn't a place in `text`. The box reads its
/// cursor this way only: a `String.Index` kept from an earlier text traps when it is measured against this one.
public func characterRange(_ range: NSRange, in text: String) -> (from: Int, to: Int)? {
    guard range.location != NSNotFound, let found = Range(range, in: text) else { return nil }
    return (text.distance(from: text.startIndex, to: found.lowerBound), text.distance(from: text.startIndex, to: found.upperBound))
}

/// Characters `from` to `to` of `text`, as the field counts them.
public func fieldRange(from: Int, to: Int, in text: String) -> NSRange {
    let start = text.index(text.startIndex, offsetBy: max(0, from), limitedBy: text.endIndex) ?? text.endIndex
    let end = text.index(text.startIndex, offsetBy: max(0, to), limitedBy: text.endIndex) ?? text.endIndex
    return NSRange(start ..< max(start, end), in: text)
}

/// The one stretch to put into a field holding `old` so that it holds `new` (put in as typing is, it can be undone).
public func fieldChange(from old: String, to new: String) -> (range: NSRange, text: String) {
    let a = Array(old), b = Array(new)
    var start = 0
    while start < a.count, start < b.count, a[start] == b[start] { start += 1 }
    var end = 0
    while end < a.count - start, end < b.count - start, a[a.count - 1 - end] == b[b.count - 1 - end] { end += 1 }
    return (fieldRange(from: start, to: a.count - end, in: old), String(b[start ..< b.count - end]))
}
