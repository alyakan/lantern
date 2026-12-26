import Foundation
import LanternSync

// The terminal on the phone (shell.ts): a "!" at the start of the message box turns it into a terminal, as on the Mac, and what a
// command prints is cleaned up the way the Mac's window does before it is shown. Text is handled as Unicode scalars throughout:
// Swift counts "\r\n" as one character, and a shell does not.

/// Whether the box is a terminal: it starts with "!". The "!" itself is not shown.
public func isTerminal(_ text: String) -> Bool { text.unicodeScalars.first == "!" }

/// Whether the box is a terminal on this Mac: only one whose welcome lists "shell" (an older one closes the link on a command).
public func isTerminal(_ text: String, canRun: Bool) -> Bool { canRun && isTerminal(text) }

/// What is typed after the "!".
public func commandOf(_ text: String) -> String {
    isTerminal(text) ? String(String.UnicodeScalarView(text.unicodeScalars.dropFirst())) : text
}

/// What the box's text becomes when its field, which shows a terminal without its "!", holds `typed`. A command that brings a "!"
/// of its own (one pasted into a terminal) isn't given a second.
public func boxText(_ typed: String, over text: String, canRun: Bool) -> String {
    isTerminal(text, canRun: canRun) ? "!" + withoutBang(typed) : typed
}

/// A terminal left: its words as an ordinary message.
public func withoutBang(_ text: String) -> String {
    String(String.UnicodeScalarView(text.unicodeScalars.drop { $0 == "!" }))
}

// How much of a command's output the phone keeps is the sync's `shellKeepChars` (a dev server can print for hours): the end of it.
/// How many lines of it a card shows until it is opened.
public let shellShownLines = 40
/// How many of a command's last lines go to Claude when it is told, and how much text at most.
public let shellTellLines = 60
public let shellTellMaxChars = 4000

private func scalars(_ s: some Sequence<Unicode.Scalar>) -> String {
    var v = String.UnicodeScalarView()
    v.append(contentsOf: s)
    return String(v)
}

/// Splits on one scalar, keeping empty parts.
private func split(_ s: String, on c: Unicode.Scalar) -> [String] {
    s.unicodeScalars.split(separator: c, omittingEmptySubsequences: false).map { scalars($0) }
}

private func replacing(_ s: String, pattern: String, with: String) -> String {
    guard let re = try? NSRegularExpression(pattern: pattern) else { return s }
    return re.stringByReplacingMatches(in: s, range: NSRange(s.startIndex..., in: s), withTemplate: with)
}

// Colour and cursor codes (CSI), titles and links (OSC), and the short two-byte ones.
private let ansi = "\u{1b}\\[[0-9;?]*[ -/]*[@-~]|\u{1b}\\][^\u{07}\u{1b}]*(?:\u{07}|\u{1b}\\\\)|\u{1b}[@-Z\\\\-_]"

private func isControl(_ v: UInt32) -> Bool {
    (v <= 0x08) || v == 0x0B || v == 0x0C || (0x0E ... 0x1F).contains(v) || v == 0x7F
}

/// Output as a terminal would show it: no colour codes, and a line redrawn with \r (a progress bar) at its last draw.
public func cleanOutput(_ raw: String) -> String {
    let plain = replacing(replacing(raw, pattern: ansi, with: ""), pattern: "\r\n", with: "\n")
    let lines = split(plain, on: "\n").map { line in split(line, on: "\r").last { !$0.isEmpty } ?? "" }
    return scalars(lines.joined(separator: "\n").unicodeScalars.filter { !isControl($0.value) })
}

/// The last `n` lines of `text`, and how many came before them.
public func lastLines(_ text: String, _ n: Int) -> (text: String, hidden: Int) {
    let trimmed = text.unicodeScalars.last == "\n" ? scalars(text.unicodeScalars.dropLast()) : text
    let lines = split(trimmed, on: "\n")
    guard lines.count > n else { return (trimmed, 0) }
    return (lines.suffix(n).joined(separator: "\n"), lines.count - n)
}

/// The end of a command's output, kept to what a phone holds.
public func keepEnd(_ text: String) -> String { text.count > shellKeepChars ? String(text.suffix(shellKeepChars)) : text }

/// A command's end in a few words: "exit 1", "stopped", or nothing for one still running or that ended with no code.
public func endLine(_ status: ShellStatus, _ code: Int?) -> String {
    if status == .stopped { return "stopped" }
    guard status != .running, let code else { return "" }
    return "exit \(code)"
}

/// What was typed, with the keyboard's smart punctuation undone: iOS turns "--" into a dash and straight quotes into curly ones as
/// you type, and neither means anything to a shell.
public func plainTyped(_ text: String) -> String {
    var out = String.UnicodeScalarView()
    for c in text.unicodeScalars {
        switch c {
        case "—": out.append(contentsOf: "--".unicodeScalars)
        case "–", "−": out.append("-")
        case "“", "”", "„": out.append("\"")
        case "‘", "’", "‚": out.append("'")
        case "…": out.append(contentsOf: "...".unicodeScalars)
        default: out.append(c)
        }
    }
    return String(out)
}

private func isBlank(_ c: Unicode.Scalar) -> Bool { c == " " || c == "\t" }

/// A command as it was typed or pasted, made into the one line the Mac runs: a line break between two commands is a "; ", a line
/// that ends with "&&", "|" and the like or is continued with "\" goes on with a space, blank lines and the break at the very end
/// go, and smart punctuation and odd spaces are undone. A character that can't be seen is left in, to be refused.
public func commandTyped(_ text: String) -> String {
    let spaced = scalars(text.unicodeScalars.map { [0xA0, 0x2007, 0x202F].contains($0.value) ? " " : $0 })
    let unbroken = replacing(plainTyped(spaced), pattern: "\r\n?", with: "\n")
    let lines = split(unbroken, on: "\n")
    if lines.count == 1 { return lines[0] }
    var out = ""
    for (i, raw) in lines.enumerated() {
        // The last line is still being typed: its spaces at the end are kept. Only spaces and tabs are taken off.
        var s = Substring.UnicodeScalarView(raw.unicodeScalars)
        while let f = s.first, isBlank(f) { s.removeFirst() }
        if i < lines.count - 1 { while let l = s.last, isBlank(l) { s.removeLast() } }
        let line = scalars(s)
        if line.isEmpty { continue }
        if out.isEmpty {
            out = line
        } else if out.unicodeScalars.last == "\\" {
            var head = Substring.UnicodeScalarView(out.unicodeScalars.dropLast())
            while let l = head.last, isBlank(l) { head.removeLast() }
            out = scalars(head) + " " + line
        } else {
            let joins = ["&&", "||", "|", ";", "&"].contains { out.hasSuffix($0) }
            out += (joins ? " " : "; ") + line
        }
    }
    return out
}

// Characters that draw nothing, or draw backwards, so a command can read one way and run another (a tab is fine).
private let hidden: [ClosedRange<UInt32>] = [0x00 ... 0x08, 0x0A ... 0x1F, 0x7F ... 0x9F, 0xAD ... 0xAD, 0x61C ... 0x61C, 0x180E ... 0x180E,
                                             0x200B ... 0x200F, 0x2028 ... 0x202E, 0x2060 ... 0x2064, 0x2066 ... 0x206F, 0xFEFF ... 0xFEFF]

/// Whether `text` has a character that can't be seen, or that changes how the text around it is drawn (never in a command to run).
public func hasHiddenChars(_ text: String) -> Bool {
    text.unicodeScalars.contains { c in hidden.contains { $0.contains(c.value) } }
}

/// A message that tells Claude what a command run from the phone printed: the command, how it ended and the end of its output, in
/// a code block nothing in the output can close. It goes into the message box to be read and sent, never sent for the person.
public func tellClaude(_ command: String, _ rawOutput: String, _ status: ShellStatus, _ code: Int?) -> String {
    let out = lastLines(cleanOutput(rawOutput), shellTellLines)
    let body = out.text.count > shellTellMaxChars ? String(out.text.suffix(shellTellMaxChars)) : out.text
    let cutStart = out.hidden > 0 || body.count < out.text.count
    var longest = 2, run = 0
    for c in (body + command).unicodeScalars {
        run = c == "`" ? run + 1 : 0
        longest = max(longest, run)
    }
    let fence = String(repeating: "`", count: longest + 1)
    let end = endLine(status, code)
    return (["I ran this in the terminal on my Mac\(end.isEmpty ? "" : " (\(end))"):", "", fence, "$ \(command)"]
        + (cutStart ? ["… (the start of the output is left out)"] : []) + [body, fence]).joined(separator: "\n")
}
