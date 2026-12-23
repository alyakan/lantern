import Foundation

/// One piece of a message you sent: words, or a fenced block of code.
public enum MessagePart: Equatable, Sendable {
    case prose(String)
    case code(CodeBlock)
}

/// What a code card in your own message shows before it is opened.
public struct CodePreview: Equatable, Sendable {
    public var text: String
    public var cut: Bool
    public init(text: String, cut: Bool) {
        self.text = text
        self.cut = cut
    }
}

/// Spaces before a fence (more than three and it is just indented text, as markdown has it), then its backticks.
private func fenceLine(_ line: String) -> (indent: Int, ticks: Int, info: String)? {
    let indent = line.prefix { $0 == " " }.count
    guard indent <= 3 else { return nil }
    let ticks = line.dropFirst(indent).prefix { $0 == "`" }.count
    guard ticks >= 3 else { return nil }
    return (indent, ticks, line.dropFirst(indent + ticks).trimmingCharacters(in: .whitespaces))
}

/// "path:3" or "path:3-9", as the path and its lines.
private func lineRange(_ rest: String) -> (path: String, start: Int, end: Int?)? {
    guard let colon = rest.lastIndex(of: ":"), colon != rest.startIndex else { return nil }
    let numbers = rest[rest.index(after: colon)...].split(separator: "-", omittingEmptySubsequences: false)
    guard (1 ... 2).contains(numbers.count), numbers.allSatisfy({ !$0.isEmpty && $0.allSatisfy { $0.isASCII && $0.isNumber } }),
          let start = Int(numbers[0]) else { return nil }
    let path = String(rest[..<colon])
    // Words that happen to end in a number ("npm run build:2") are not a file.
    guard !path.contains(where: \.isWhitespace) || path.contains("/") || path.contains(".") else { return nil }
    return (path, start, numbers.count == 2 ? Int(numbers[1]) : nil)
}

/// One word with a folder or an extension in it, or a dot file.
private func isFileName(_ word: String) -> Bool {
    guard !word.contains(where: \.isWhitespace) else { return false }
    if word.contains("/") || word.hasPrefix(".") { return true }
    let ext = word.split(separator: ".", omittingEmptySubsequences: false)
    return ext.count > 1 && !ext[0].isEmpty && (1 ... 8).contains(ext[ext.count - 1].count) && ext[ext.count - 1].allSatisfy { $0.isLetter || $0.isNumber }
}

/// The fence's language, and the file and lines it names ("ts src/a.ts:3-9"). A fence line that says more than that (words
/// typed after the backticks) is kept whole, as the card's header: none of it goes unseen.
private func codeBlock(_ info: String, _ text: String) -> CodeBlock {
    let word = info.prefix { $0.isLetter || $0.isNumber || "_+-#.".contains($0) }
    let after = info.dropFirst(word.count)
    let lang = after.isEmpty || after.first == ":" || after.first?.isWhitespace == true ? String(word) : ""
    let rest = String(info.dropFirst(lang.count).drop { $0 == ":" || $0.isWhitespace })
    if rest.isEmpty { return CodeBlock(lang: lang, text: text) }
    if rest.hasPrefix("title=") {
        let t = fenceTitle(rest)
        return CodeBlock(lang: lang, text: text, title: t.title, start: t.start, end: t.end)
    }
    if let at = lineRange(rest) { return CodeBlock(lang: lang, text: text, title: at.path, start: at.start, end: at.end) }
    if isFileName(rest) { return CodeBlock(lang: lang, text: text, title: rest) }
    return CodeBlock(lang: "", text: text, title: info)
}

/// A message you sent, as its words and its fenced blocks of code. Only a closed fence is code; anything else stays as the
/// words you wrote, and a message with no code is one piece, untouched. The code is kept to the character.
public func messageParts(_ text: String) -> [MessagePart] {
    guard text.contains("```") else { return [.prose(text)] }
    let lines = text.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
    var parts: [MessagePart] = []
    var words: [String] = []
    var hasCode = false
    // The blank lines around a block are only what kept it apart from the words.
    func endWords() {
        let blank = { (s: String) in s.trimmingCharacters(in: .whitespaces).isEmpty }
        while let first = words.first, blank(first) { words.removeFirst() }
        while let last = words.last, blank(last) { words.removeLast() }
        if !words.isEmpty { parts.append(.prose(words.joined(separator: "\n"))) }
        words = []
    }
    // The longest fence that could still close: one look from the end, so many unclosed fences don't each read to the end.
    var closers = [Int](repeating: 0, count: lines.count + 1)
    for i in lines.indices.reversed() {
        let f = fenceLine(lines[i])
        closers[i] = max(closers[i + 1], f.map { $0.info.isEmpty ? $0.ticks : 0 } ?? 0)
    }
    var i = 0
    while i < lines.count {
        if let open = fenceLine(lines[i]), !open.info.contains("`"), closers[i + 1] >= open.ticks {
            var end = i + 1
            while end < lines.count, !(fenceLine(lines[end]).map { $0.info.isEmpty && $0.ticks >= open.ticks } ?? false) { end += 1 }
            if end < lines.count {
                // An indented fence takes as much off the front of its lines.
                let code = lines[(i + 1) ..< end].map { line in
                    String(line.dropFirst(min(open.indent, line.prefix { $0 == " " }.count)))
                }.joined(separator: "\n")
                if !code.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    endWords()
                    parts.append(.code(codeBlock(open.info, code)))
                    hasCode = true
                    i = end + 1
                    continue
                }
                words.append(contentsOf: lines[i ... end])
                i = end + 1
                continue
            }
        }
        words.append(lines[i])
        i += 1
    }
    guard hasCode else { return [.prose(text)] }
    endWords()
    return parts
}

/// A block of more than this many lines is shown cut.
private let wholeCodeLines = 14
/// ...to this many.
private let cutCodeLines = 12
/// ...and no more characters than this (one minified line can be megabytes).
private let codeChars = 2000

/// The code a card in your own message shows: all of a short block, the start of a long one.
public func codePreview(_ code: String) -> CodePreview {
    let lines = code.components(separatedBy: "\n")
    var shown = lines.count > wholeCodeLines ? lines.prefix(cutCodeLines).joined(separator: "\n") : code
    if shown.count > codeChars { shown = String(shown.prefix(codeChars)) }
    return CodePreview(text: shown, cut: shown.count < code.count)
}
