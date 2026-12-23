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

/// What a tool is said to do when all that is known is its name: its verb, else "Using a tool". Never what it was given.
private func toolVerb(named name: String) -> String {
    if let verb = toolVerbs[name] { return verb }
    return "Using a tool"
}

/// From a Mac that doesn't name the tool: a line in the shape the hub's row has for a tool's step ("Bash cargo test", "Read /Users/…",
/// "mcp__x__y {…}", "ToolSearch select:…") is the tool's, and says its verb. A tool's name is one word of letters, digits and
/// underscores that begins in a capital and has another inside ("ToolSearch", "TaskOutput") or has "mcp__" in front; a plain
/// capitalised word ("Thinking") is not.
private func legacyToolStepVerb(_ line: String) -> String? {
    let first = line.split(whereSeparator: \.isWhitespace).first.map(String.init) ?? line
    if let verb = toolVerbs[first] { return verb }
    if first.hasPrefix("mcp__") { return "Using a tool" }
    let word = first.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "_") }
    if word, first.first?.isUppercase == true, first.dropFirst().contains(where: \.isUppercase), first.contains(where: \.isLowercase) { return "Using a tool" }
    return nil
}

/// Words a command begins with, which a sentence in lower case never does at its start.
private let commandWords: Set<String> = [
    "git", "echo", "npm", "npx", "yarn", "pnpm", "cargo", "cd", "ls", "cat", "curl", "wget", "ssh", "scp", "rm", "mv", "cp", "sudo",
    "docker", "kubectl", "python", "python3", "node", "swift", "xcodebuild", "xcrun", "xcodegen", "brew", "sed", "awk", "grep", "rg",
    "bash", "sh", "zsh", "export", "chmod", "mkdir", "tar", "gh", "pip", "printf", "osascript", "sleep", "pkill", "killall", "tee",
    "xargs", "tail", "mysql", "psql", "redis-cli", "openssl", "security",
]

/// Whether a line reads as words. A command, a path, a flag or an assignment doesn't: "cargo clippy --manifest-path
/// src-tauri/Cargo.toml", "PATH=/Users/…/bin npx vitest", "/private/tmp/x.sh", "ls | wc -l", "git push origin main", "-pSECRET",
/// "token=abc".
func isPlainLine(_ line: String) -> Bool {
    let text = line.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !text.isEmpty else { return false }
    if text.contains("&&") || text.contains("||") || text.contains(" | ") || text.contains("$(") || text.contains("`") { return false }
    let tokens = text.split(whereSeparator: \.isWhitespace).map { $0.trimmingCharacters(in: CharacterSet(charactersIn: "\"'()[],;:")) }
    if let head = tokens.first, head.first?.isLowercase == true, commandWords.contains(head) { return false }
    for token in tokens {
        // A flag: "--manifest-path", "-n", "-pSECRET". A dash and a digit or symbol ("-5", "- item") is not one.
        if token.hasPrefix("-"), token.count > 1, let second = token.dropFirst().first, second.isLetter || second == "-" { return false }
        // name=value, whatever the case of the name.
        if let eq = token.firstIndex(of: "="), eq != token.startIndex { return false }
        if token.contains("/") {
            if token.hasPrefix("/") || token.hasPrefix("~") || token.hasPrefix(".") || token.hasPrefix("$") { return false }
            // src/store.ts, mobile/src/net: a path has two slashes or a file's dot; "and/or" and "yes/no" are words.
            let slashes = token.filter { $0 == "/" }.count
            if slashes >= 2 || token.split(separator: "/").last?.contains(".") == true { return false }
        }
    }
    return true
}

/// What a thread is doing, as one plain line, and only ever words that are the thread's own or Lantern's: its checklist's step as it
/// wrote it, else "Waiting on a background job" when it is parked, else the tool it is in as a verb, else what it last said when that
/// reads as words. What a tool was given and what a job is called are never shown. Nil when it says none (the card then says its state).
public func plainStatus(_ c: RemoteChat) -> String? {
    func clean(_ s: String?) -> String? {
        guard let t = s?.trimmingCharacters(in: .whitespacesAndNewlines), !t.isEmpty else { return nil }
        return t
    }
    if let p = c.progress {
        if p.parked == true { return "Waiting on a background job" }
        if let step = clean(p.step), isPlainLine(step) { return step }
    }
    guard let line = clean(c.preview) else { return nil }
    if let tool = c.previewTool {
        // A Mac that says what the preview is: a tool's name (its step is never shown), or "" for words.
        if let name = clean(tool) { return toolVerb(named: name) }
        return isPlainLine(line) ? line : nil
    }
    // A Mac that doesn't say: the line may be a tool's step whatever the thread's state (a tool waiting for approval is "needs you" and
    // still the line), so it is read as one first, and said as its verb.
    if let verb = legacyToolStepVerb(line) { return verb }
    return isPlainLine(line) ? line : nil
}
