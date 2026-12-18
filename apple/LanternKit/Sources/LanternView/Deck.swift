import Foundation
import LanternSync

/// Cards: a deck is one message of Claude's holding a stage of the work as short flash cards (docs/cards-format.md). This
/// reads a deck, writes the one "Deck answers" message that sends the user's marks, and reads it back to show a sent deck's
/// marks. The Mac's src/lib/deck.ts reads and writes the same text, so Claude can't tell the two apart.

public enum CardKind: String, Equatable, Hashable, Sendable {
    case card, check
}

public enum Severity: String, Equatable, Hashable, Sendable {
    case blocker, shouldFix = "should-fix", nit
}

public struct CheckAnswer: Equatable, Hashable, Sendable {
    public var letter: String
    public var text: String
    public var right: Bool
}

public struct DeckCard: Equatable, Hashable, Sendable, Identifiable {
    /// "card-3", "check-1": unique in a deck.
    public var key: String
    public var kind: CardKind
    public var n: Int
    public var title: String
    /// Claude rewrote it after the user asked for a change.
    public var changed: Bool
    /// One sentence under the title (a check has none).
    public var gist: String
    /// The rest of the front, as markdown (a check's answers taken out).
    public var front: String
    /// The back: the why, as markdown ("" when the card has none).
    public var back: String
    public var files: [String]
    public var severity: Severity?
    public var covers: [String]
    public var answers: [CheckAnswer]

    public var id: String { key }
    /// A finding or a concern: answered Agree or Reject rather than Got it or Change.
    public var isFinding: Bool { severity != nil }
}

public struct Deck: Equatable, Hashable, Sendable {
    /// "Plan", "Built", "Findings", … as Claude wrote it.
    public var name: String
    public var title: String
    /// What Claude wrote between the heading and the first card.
    public var lead: String
    public var cards: [DeckCard]

    public var isPlan: Bool { name.lowercased() == "plan" }
}

nonisolated(unsafe) private let deckHeadingRe = try! Regex(#"^#\s+(?:\*\*)?([A-Za-z][\w-]*(?:\s+[A-Za-z][\w-]*)?)\s+deck(?:\*\*)?\s*[—–:-]+\s*(.*)$"#).ignoresCase()
nonisolated(unsafe) private let cardHeadingRe = try! Regex(#"^##\s+(Card|Check)\s+(\d+)\s*[—–:-]+\s*(.*)$"#).ignoresCase()
nonisolated(unsafe) private let backRe = try! Regex(#"^###\s+(why|back)\b.*$"#).ignoresCase()
nonisolated(unsafe) private let metaRe = try! Regex(#"^(?:\*\*)?(Files|Severity|Covers|Base)(?:\*\*)?\s*:(?:\*\*)?\s*(.*)$"#).ignoresCase()
nonisolated(unsafe) private let answerRe = try! Regex(#"^([A-F])[.)]\s+(.*)$"#)
nonisolated(unsafe) private let rightRe = try! Regex(#"\s*\(right\)\s*$"#).ignoresCase()
nonisolated(unsafe) private let changedRe = try! Regex(#"\s*\(changed\)\s*$"#).ignoresCase()
nonisolated(unsafe) private let fenceRe = try! Regex(#"^\s*(```|~~~)"#)
nonisolated(unsafe) private let notGistRe = try! Regex(#"^(```|~~~|[-*+>|]\s|\d+[.)]\s|#)"#)

private func caps(_ m: Regex<AnyRegexOutput>.Match) -> [String] {
    m.output.map { $0.substring.map(String.init) ?? "" }
}

private func trim(_ s: some StringProtocol) -> String {
    s.trimmingCharacters(in: .whitespaces)
}

private func titleCase(_ s: String) -> String {
    s.split(whereSeparator: \.isWhitespace).map { $0.prefix(1).uppercased() + $0.dropFirst() }.joined(separator: " ")
}

/// The deck's heading, if `text` opens with one: its name and title.
public func deckHeading(_ text: String) -> (name: String, title: String)? {
    let first = trim(text.split(separator: "\n", omittingEmptySubsequences: false).first { !trim($0).isEmpty } ?? "")
    guard let m = try? deckHeadingRe.wholeMatch(in: first) else { return nil }
    let c = caps(m)
    return (titleCase(c[1]), trim(c[2].replacingOccurrences(of: "**", with: "")))
}

private func severityOf(_ s: String) -> Severity? {
    let word = trim(s).lowercased().replacingOccurrences(of: #"[`*.]"#, with: "", options: .regularExpression).replacingOccurrences(of: #"\s+"#, with: "-", options: .regularExpression)
    return [Severity.blocker, .shouldFix, .nit].first { word.hasPrefix($0.rawValue) }
}

private func listOf(_ s: String) -> [String] {
    s.split(separator: ",").map {
        trim(trim($0.replacingOccurrences(of: "**", with: "")).replacingOccurrences(of: #"^`+|`+$"#, with: "", options: .regularExpression))
    }.filter { !$0.isEmpty }
}

/// A deck message, read: nil when it isn't one. A deck still streaming in reads as far as it has come.
public func readDeck(_ text: String) -> Deck? {
    guard let heading = deckHeading(text) else { return nil }
    let lines = text.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
    let start = (lines.firstIndex { !trim($0).isEmpty } ?? 0) + 1
    var lead: [String] = []
    var sections: [(head: [String], lines: [String])] = []
    var fence = false
    for line in lines.dropFirst(start) {
        if (try? fenceRe.prefixMatch(in: line)) != nil { fence.toggle() }
        if !fence, let m = try? cardHeadingRe.wholeMatch(in: trim(line)) {
            sections.append((caps(m), []))
        } else if !sections.isEmpty {
            sections[sections.count - 1].lines.append(line)
        } else {
            lead.append(line)
        }
    }
    return Deck(name: heading.name, title: heading.title, lead: lead.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines), cards: sections.map { readCard($0.head, $0.lines) })
}

private func readCard(_ head: [String], _ lines: [String]) -> DeckCard {
    let kind: CardKind = head[1].lowercased() == "check" ? .check : .card
    let n = Int(head[2]) ?? 0
    let rawTitle = trim(head[3].replacingOccurrences(of: "**", with: ""))
    // The back starts at its own heading, outside a code block.
    var fence = false
    var backAt: Int?
    for (i, line) in lines.enumerated() {
        if (try? fenceRe.prefixMatch(in: line)) != nil { fence.toggle() }
        if !fence, backAt == nil, (try? backRe.wholeMatch(in: trim(line))) != nil { backAt = i }
    }
    let frontLines = backAt.map { Array(lines[..<$0]) } ?? lines
    let back = backAt.map { lines[($0 + 1)...].joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines) } ?? ""
    let changed = rawTitle.contains(changedRe)
    var card = DeckCard(key: "\(kind.rawValue)-\(n)", kind: kind, n: n, title: trim(rawTitle.replacing(changedRe, with: "")), changed: changed, gist: "", front: "", back: back, files: [], severity: nil, covers: [], answers: [])
    var rest: [String] = []
    fence = false
    for line in frontLines {
        let t = trim(line)
        if (try? fenceRe.prefixMatch(in: t)) != nil { fence.toggle() }
        let meta = fence ? nil : try? metaRe.wholeMatch(in: t)
        let answer = fence || kind != .check ? nil : try? answerRe.wholeMatch(in: t)
        if let meta {
            let c = caps(meta)
            switch c[1].lowercased() {
            case "files": card.files = listOf(c[2])
            case "severity": card.severity = severityOf(c[2])
            case "covers": card.covers = listOf(c[2])
            default: break
            }
        } else if let answer {
            let c = caps(answer)
            card.answers.append(CheckAnswer(letter: c[1], text: trim(c[2].replacing(rightRe, with: "")), right: c[2].contains(rightRe)))
        } else if !fence, card.gist.isEmpty, kind == .card, !t.isEmpty, (try? notGistRe.prefixMatch(in: t)) == nil, !rest.contains(where: { !trim($0).isEmpty }) {
            card.gist = t
        } else {
            rest.append(line)
        }
    }
    card.front = rest.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
    return card
}

// MARK: - Marks and the answers that send them

public enum Mark: Equatable, Hashable, Sendable {
    case got
    case change(String)
    case agree
    case reject
    case pick(String)
}

public typealias Marks = [String: Mark]

/// How a locked plan is built: straight through, or stopping on a card after each step.
public enum BuildPace: String, Equatable, Hashable, Sendable {
    case through, each

    public var line: String {
        switch self {
        case .through: "Then: lock the plan and build straight through."
        case .each: "Then: lock the plan and build, a card after each step."
        }
    }
}

/// A prompt that sends a deck's answers.
public func isDeckAnswers(_ text: String) -> Bool {
    trim(text).lowercased().hasPrefix("deck answers")
}

/// Every card of the deck has a mark.
public func allMarked(_ deck: Deck, _ marks: Marks) -> Bool {
    deck.cards.allSatisfy { marks[$0.key] != nil }
}

/// The cards that ask for a change.
public func changesOf(_ deck: Deck, _ marks: Marks) -> [DeckCard] {
    deck.cards.filter { if case .change = marks[$0.key] { true } else { false } }
}

/// A mark's tone, as the strip and the progress bar colour it.
public enum MarkTone: Equatable, Sendable {
    case got, change, reject, wrong
}

public func markTone(_ mark: Mark?, _ card: DeckCard) -> MarkTone? {
    switch mark {
    case nil: nil
    case .got, .agree: .got
    case .change: .change
    case .reject: .reject
    case let .pick(letter): card.answers.first { $0.letter == letter }?.right == true ? .got : .wrong
    }
}

private func oneLine(_ s: String) -> String {
    s.replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
        .trimmingCharacters(in: .whitespaces)
        .replacingOccurrences(of: #"[.\s]+$"#, with: "", options: .regularExpression)
}

private func markLine(_ card: DeckCard, _ mark: Mark) -> String {
    let label = "\(card.kind == .check ? "Check" : "Card") \(card.n)"
    switch mark {
    case .got: return "\(label): Got it."
    case .agree: return "\(label): Agree."
    case .reject: return "\(label): Reject."
    case let .change(note):
        let said = oneLine(note)
        return "\(label): Change: \(said.isEmpty ? "change this card" : said)."
    case let .pick(letter):
        let right = card.answers.first { $0.right }?.letter
        return "\(label): picked \(letter)\(right.map { $0 == letter ? " (right)" : " (wrong)" } ?? "")."
    }
}

/// The message that sends a deck: a line per marked card, in order, then how to build (a Plan deck with nothing to change),
/// then the user's own note.
public func deckAnswers(_ deck: Deck, _ marks: Marks, pace: BuildPace = .through, note: String = "") -> String {
    var lines = ["Deck answers — \(deck.name) deck"]
    for card in deck.cards {
        if let mark = marks[card.key] { lines.append(markLine(card, mark)) }
    }
    if deck.isPlan, changesOf(deck, marks).isEmpty { lines.append(pace.line) }
    let own = note.trimmingCharacters(in: .whitespacesAndNewlines)
    return own.isEmpty ? lines.joined(separator: "\n") : lines.joined(separator: "\n") + "\n\n" + own
}

nonisolated(unsafe) private let cardLineRe = try! Regex(#"^Card\s+(\d+):\s*(Got it|Agree|Reject|Change:\s*(.*))\.?$"#).ignoresCase()
nonisolated(unsafe) private let checkLineRe = try! Regex(#"^Check\s+(\d+):\s*picked\s+([A-F])\b"#).ignoresCase()

/// A sent deck's marks, read back from the answers message that sent it (empty when it isn't one).
public func marksFromAnswers(_ text: String) -> Marks {
    var marks: Marks = [:]
    guard isDeckAnswers(text) else { return marks }
    for raw in text.split(separator: "\n") {
        let line = trim(raw)
        if let m = try? cardLineRe.wholeMatch(in: line) {
            let c = caps(m)
            let word = c[2].lowercased()
            let key = "card-\(c[1])"
            if word.hasPrefix("got") { marks[key] = .got }
            else if word == "agree" { marks[key] = .agree }
            else if word == "reject" { marks[key] = .reject }
            else { marks[key] = .change(trim(c[3].replacingOccurrences(of: #"\.$"#, with: "", options: .regularExpression))) }
        } else if let m = try? checkLineRe.prefixMatch(in: line) {
            let c = caps(m)
            marks["check-\(c[1])"] = .pick(c[2].uppercased())
        }
    }
    return marks
}

/// What a question about one card sends.
public func askText(_ card: DeckCard, _ question: String) -> String {
    "About \(card.kind.rawValue) \(card.n) — \(card.title): \(question.trimmingCharacters(in: .whitespacesAndNewlines))"
}

nonisolated(unsafe) private let askRe = try! Regex(#"^About\s+(card|check)\s+(\d+)\b[^:\n]*:\s*([\s\S]*)$"#).ignoresCase()

/// The card a prompt asks about, and the question; nil when it isn't one.
public func askedAbout(_ text: String) -> (key: String, question: String)? {
    guard let m = try? askRe.wholeMatch(in: text.trimmingCharacters(in: .whitespacesAndNewlines)) else { return nil }
    let c = caps(m)
    return ("\(c[1].lowercased())-\(c[2])", c[3].trimmingCharacters(in: .whitespacesAndNewlines))
}

public struct Tally: Equatable, Sendable {
    public var got = 0, change = 0, agree = 0, reject = 0, right = 0, wrong = 0, marked = 0, total = 0
}

public func tally(_ deck: Deck, _ marks: Marks) -> Tally {
    var t = Tally(total: deck.cards.count)
    for card in deck.cards {
        guard let m = marks[card.key] else { continue }
        t.marked += 1
        switch m {
        case .got: t.got += 1
        case .change: t.change += 1
        case .agree: t.agree += 1
        case .reject: t.reject += 1
        case .pick: if markTone(m, card) == .got { t.right += 1 } else { t.wrong += 1 }
        }
    }
    return t
}

/// The cards to list beside the one on show: every index but `at` (all of them at the recap).
public func otherCardsOf(_ deck: Deck, at: Int) -> [Int] {
    deck.cards.indices.filter { $0 != at }
}

// MARK: - A deck in a chat

/// A question asked about one card, and what came back.
public struct CardAsk: Equatable, Hashable, Sendable, Identifiable {
    public var id: String
    public var question: String
    /// Claude's answer so far (empty while it hasn't come).
    public var answer: String
    public var streaming: Bool
}

/// A deck as a chat holds it: whether it can still be marked, the marks it was sent with, a rewrite's carried marks, and
/// the questions asked about its cards.
public struct DeckState: Equatable, Hashable, Sendable {
    public var deck: Deck
    /// The newest deck, not sent yet: marks can be given.
    public var live: Bool
    /// The answers that sent it, read back (nil: not sent).
    public var sent: Marks?
    /// A rewritten deck keeps the marks of the cards that didn't change.
    public var carried: Marks
    public var asks: [String: [CardAsk]]
}

/// What a chat's items say of the deck at `index`. A question about a card ("About card 2 — …") and its answer belong to
/// the deck; answers that send it close it; a later deck or page does too.
public func deckState(_ items: [Item], _ index: Int, _ deck: Deck) -> DeckState {
    var asks: [String: [CardAsk]] = [:]
    var sent: Marks?
    var closed = false
    var asking: (key: String, id: String, question: String)?
    var answer = ""
    var streaming = false
    func flush() {
        guard let a = asking else { return }
        asks[a.key, default: []].append(CardAsk(id: a.id, question: a.question, answer: answer.trimmingCharacters(in: .whitespacesAndNewlines), streaming: streaming))
        asking = nil
        answer = ""
        streaming = false
    }
    scan: for item in items[(index + 1)...] {
        switch item {
        case let .user(u):
            flush()
            if let about = askedAbout(u.text) {
                asking = (about.key, u.id, about.question)
            } else {
                if isDeckAnswers(u.text) { sent = marksFromAnswers(u.text) }
                closed = true
                break scan
            }
        case let .assistant(a):
            if readDeck(a.text) != nil || readPage(a.text) != nil {
                closed = true
                break scan
            }
            if asking != nil {
                answer += (answer.isEmpty ? "" : "\n\n") + a.text
                streaming = a.streaming
            }
        default:
            continue
        }
    }
    flush()
    // The answers just before it, when they asked for changes: the rewrite keeps the unchanged cards' marks.
    var carried: Marks = [:]
    if let before = items[..<index].last(where: { $0.kind == .user }), case let .user(u) = before, isDeckAnswers(u.text) {
        for (key, mark) in marksFromAnswers(u.text) {
            if case .change = mark { continue }
            if deck.cards.contains(where: { $0.key == key && !$0.changed }) { carried[key] = mark }
        }
    }
    return DeckState(deck: deck, live: !closed && sent == nil, sent: sent, carried: carried, asks: asks)
}
