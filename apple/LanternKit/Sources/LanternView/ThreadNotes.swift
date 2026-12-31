import Foundation

// What Lantern tells a chat about its threads, drawn as the Mac draws it (wakeNote.ts noteParts): a thread that finished its turn
// is a report card with its last message, anything else Lantern said is a quiet line, and what the user wrote after the notes is
// their own message.

/// One of Lantern's notes in a chat with threads.
public enum ThreadNote: Equatable, Sendable {
    /// A thread finished its turn: its name, its last message (its report), and whether the turn ended in an error.
    case report(name: String, message: String, error: Bool)
    /// Anything else, and the thread it is about.
    case line(String, about: ThreadMention? = nil)
}

/// A thread's report, as a card in its chat.
public struct ReportRow: Equatable, Sendable {
    public var key: String
    public var name: String
    public var message: String
    public var error: Bool
    public var at: Int?
}

/// A thread the chat started, as a card where it started it.
public struct StartedRow: Equatable, Sendable {
    public var key: String
    public var name: String
}

/// The tool a chat starts a thread with.
public let startThreadTool = "mcp__lantern__start_thread"

private let who = "(?:agent|thread|worker)"

private func match(_ pattern: String, _ text: String) -> [String?]? {
    guard let re = try? NSRegularExpression(pattern: pattern, options: [.dotMatchesLineSeparators]),
          let m = re.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) else { return nil }
    return (0 ..< m.numberOfRanges).map { i in Range(m.range(at: i), in: text).map { String(text[$0]) } }
}

/// One note's words, as the chat shows them.
func threadNote(_ inner: String, about: ThreadMention? = nil) -> ThreadNote {
    if let m = match(#"^\#(who) "(.+?)" \(\w+\) finished its turn( with an error)?\. Its closing message, quoted \([^)]*\): "(.*)"(?: \(clipped[^)]*\))?$"#, inner) {
        return .report(name: m[1] ?? "A thread", message: m[3] ?? "", error: m[2] != nil)
    }
    if let m = match(#"^\#(who) "(.+?)" \(\w+\) stopped unexpectedly"#, inner) { return .line("\(m[1] ?? "A thread") stopped unexpectedly", about: about) }
    if let m = match(#"^\#(who) "(.+?)" \(\w+\) asked the user with a card, and the user answered it.*?\(quoted\): "(.*)"$"#, inner) {
        return .line("You answered \(m[1] ?? "a thread"): \(m[2] ?? "")", about: about)
    }
    if let m = match(#"^the user messaged \#(who) "(.+?)" \(\w+\) directly\. They wrote \(quoted\): "(.*)"$"#, inner) {
        return .line("You messaged \(m[1] ?? "a thread"): \(m[2] ?? "")", about: about)
    }
    if let m = match(#"^\#(who) "(.+?)" \(\w+\) has been waiting on the user"#, inner) { return .line("\(m[1] ?? "A thread") is waiting for you", about: about) }
    return .line("A note from Lantern")
}

/// The thread notes a message starts with, and what the user wrote after them (nil when nothing). Nil when the message has no
/// note about a thread: it is drawn as it always was.
public func threadNotes(_ text: String) -> (notes: [ThreadNote], rest: String?)? {
    let paragraphs = text.trimmingCharacters(in: .whitespacesAndNewlines).components(separatedBy: "\n\n")
    var notes: [ThreadNote] = []
    var about = false
    var open: String?
    var i = 0
    while i < paragraphs.count {
        let p = paragraphs[i]
        if let had = open {
            open = had + "\n\n" + p
        } else if p.hasPrefix("[Lantern: ") {
            open = p
        } else {
            break
        }
        if let note = open, note.hasSuffix("]") {
            let inner = String(note.dropFirst("[Lantern: ".count).dropLast())
            if inner.range(of: #"^(?:the user \w+ )?\#(who) ""#, options: .regularExpression) != nil { about = true }
            notes.append(threadNote(inner, about: threadMention(note)))
            open = nil
        }
        i += 1
    }
    guard about else { return nil }
    let rest = paragraphs[i...].joined(separator: "\n\n").trimmingCharacters(in: .whitespacesAndNewlines)
    return (notes, rest.isEmpty ? nil : rest)
}
