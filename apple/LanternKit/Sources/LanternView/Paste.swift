import Foundation

/// Long text, as the Claude app treats it (the React Native app's rules, mobile/src/view/paste.ts): a paste that big is not left
/// in the message box (where it would fill the screen) but held as a card above it, and a message that long is a short card in
/// the chat that opens to all of it. Counted in Characters, not UTF-16 units, so an emoji counts as one.

/// A paste or a message this long (in characters) is a card.
public let longChars = 500
/// ...or this many lines.
public let longLines = 10

/// How many lines `text` has, its trailing whitespace not counting.
public func linesOf(_ text: String) -> Int {
    var s = Substring(text)
    while let last = s.last, last.isWhitespace { s = s.dropLast() }
    return s.isEmpty ? 1 : s.components(separatedBy: "\n").count
}

/// Whether `text` is long enough to be held apart: a paste, or a message in the chat.
public func isLong(_ text: String) -> Bool {
    text.count >= longChars || linesOf(text) >= longLines
}

/// What a change to the box inserted, when it is long: the box's words were `prev`, and now they are `next`. The inserted stretch
/// is what is between the words they still share at the start and at the end (a paste in the middle of a line leaves both sides
/// in place). Nil for typing, a short paste, or a change that took words away.
public func pastedPart(_ prev: String, _ next: String) -> (pasted: String, rest: String)? {
    guard next.count > prev.count else { return nil }
    let p = Array(prev), n = Array(next)
    var start = 0
    while start < p.count && p[start] == n[start] { start += 1 }
    var end = 0
    while end < p.count - start && p[p.count - 1 - end] == n[n.count - 1 - end] { end += 1 }
    let pasted = String(n[start ..< n.count - end])
    guard isLong(pasted) else { return nil }
    return (pasted, String(n[0 ..< start]) + String(n[(n.count - end)...]))
}

/// The first few lines of `text`, for a card's preview: blank lines left out.
public func previewOf(_ text: String, lines: Int = 3) -> String {
    text.components(separatedBy: "\n")
        .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
        .filter { !$0.isEmpty }
        .prefix(lines)
        .joined(separator: "\n")
}

/// How big a held text is, for its card: "42 lines", or "812 characters" for one line.
public func sizeOf(_ text: String) -> String {
    let lines = linesOf(text)
    return lines > 1 ? "\(lines) lines" : "\(text.count) characters"
}

/// What a message is made of when it goes: every part trimmed, empty ones left out, joined by a blank line, the held pastes
/// first. Words starting with "/" go first instead, so a command is the message's first word.
public func messageWith(held: [String], text: String) -> String {
    let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
    let pasted = held.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
    // Words starting with "/" go first, so a command is the message's first word; else the pastes go first, in order.
    let parts = words.hasPrefix("/") ? [words] + pasted : pasted + [words]
    return parts.filter { !$0.isEmpty }.joined(separator: "\n\n")
}