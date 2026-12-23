import Foundation
import LanternProtocol

// Two things the Threads sheet owes its reader: rows that stay where they were, and a line under each name that says what the
// thread is doing in words, never in a shell command.

/// How old a chat is, as its slot says it: threads are named w1, w2, … as they start, so the number is their age. A chat whose slot has
/// no number goes last.
func startOrder(_ slot: String) -> Int {
    let digits = slot.reversed().prefix { $0.isASCII && $0.isNumber }
    return digits.isEmpty ? Int.max : Int(String(digits.reversed())) ?? Int.max
}

/// Oldest first, and the same every time: what a thread does never moves its row (only its group changing does).
func startedBefore(_ a: RemoteChat, _ b: RemoteChat) -> Bool {
    let x = startOrder(a.slot), y = startOrder(b.slot)
    return x != y ? x < y : a.slot < b.slot
}

/// What a tool's step is called when it has to be said in words: "Bash cargo clippy --manifest-path …" is "Running a command".
private let toolVerbs: [String: String] = [
    "Bash": "Running a command", "BashOutput": "Running a command",
    "Read": "Reading files", "NotebookRead": "Reading files",
    "Edit": "Editing code", "MultiEdit": "Editing code", "Write": "Editing code", "NotebookEdit": "Editing code",
    "Grep": "Searching the code", "Glob": "Searching the code", "LS": "Searching the code",
    "WebFetch": "Looking something up", "WebSearch": "Looking something up",
    "Task": "Working with a helper", "Agent": "Working with a helper",
    "TodoWrite": "Planning", "Skill": "Using a skill", "advisor": "Asking the advisor",
]

/// A tool step in the shape the hub's row line has it ("Bash cargo test", "Read /Users/…", "mcp__lantern__todo_add …"): the plain
/// words for it, else nil.
private func toolStepVerb(_ line: String) -> String? {
    let first = line.split(separator: " ", maxSplits: 1).first.map(String.init) ?? line
    if let verb = toolVerbs[first] { return verb }
    if first.hasPrefix("mcp__") { return "Using a tool" }
    return nil
}

/// Whether a line reads as words. A command, a path or an environment assignment doesn't: "cargo clippy --manifest-path
/// src-tauri/Cargo.toml", "PATH=/Users/…/bin npx vitest", "/private/tmp/x.sh", "ls | wc -l".
func isPlainLine(_ line: String) -> Bool {
    let text = line.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !text.isEmpty else { return false }
    if text.contains("&&") || text.contains("||") || text.contains(" | ") || text.contains("$(") || text.contains("`") { return false }
    for raw in text.split(whereSeparator: \.isWhitespace) {
        let token = raw.trimmingCharacters(in: CharacterSet(charactersIn: "\"'()[],;:"))
        if token.hasPrefix("--") && token.count > 2 { return false }
        if token.hasPrefix("-") && token.count == 2, token.last?.isLetter == true { return false }
        // NAME=value
        if let eq = token.firstIndex(of: "="), eq != token.startIndex, token[..<eq].allSatisfy({ $0.isUppercase || $0 == "_" || $0.isNumber }) { return false }
        if token.contains("/") {
            if token.hasPrefix("/") || token.hasPrefix("~") || token.hasPrefix(".") || token.hasPrefix("$") { return false }
            // src/store.ts, mobile/src/net: a path has two slashes or a file's dot; "and/or" and "yes/no" are words.
            let slashes = token.filter { $0 == "/" }.count
            if slashes >= 2 || token.split(separator: "/").last?.contains(".") == true { return false }
        }
    }
    return true
}

/// What a thread is doing, as one plain line: its checklist's step, else what it waits on in words, else the tool it is in as a
/// verb, else what it last said when that reads as words. Nil when it says none (the card then says its state).
public func plainStatus(_ c: RemoteChat) -> String? {
    func clean(_ s: String?) -> String? {
        guard let t = s?.trimmingCharacters(in: .whitespacesAndNewlines), !t.isEmpty else { return nil }
        return t
    }
    if let p = c.progress {
        if p.parked == true {
            if let on = clean(p.waitingOn), isPlainLine(on) { return "Waiting on \(on)" }
            return "Waiting on a background job"
        }
        if let step = clean(p.step), isPlainLine(step) { return step }
    }
    guard let line = clean(c.preview) else { return nil }
    if let verb = toolStepVerb(line) { return verb }
    return isPlainLine(line) ? line : nil
}
