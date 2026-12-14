import Foundation
import LanternSync

/// Step by step's pages, as a phone reads them (Cards' decks are in Deck.swift; a chat from before Cards keeps its pages). A page is a message of Claude's whose first line is a heading in one of
/// Lantern's shapes ("# Step 2 of 4 — Bump the version"); the phone shows it as a card with its buttons, and each button
/// sends what the Mac's own buttons send, so Claude can't tell them apart.
public enum PageKind: String, Equatable, Hashable, Sendable {
    case frame, plan, planComplete, planUpdate, step, done, file, summary, evidence, fix, overview, part, `switch`
}

/// Done on the phone itself, not sent to Claude: open what the chat changed, or start a new chat in its project.
public enum PageGo: Equatable, Hashable, Sendable {
    case changes, new
}

public struct PageAction: Equatable, Hashable, Sendable {
    public var label: String
    /// What is sent to Claude when it is pressed (nil: it only dismisses).
    public var reply: String?
    public var primary: Bool
    public var go: PageGo?

    public init(label: String, reply: String?, primary: Bool, go: PageGo? = nil) {
        self.label = label
        self.reply = reply
        self.primary = primary
        self.go = go
    }
}

public struct Page: Equatable, Hashable, Sendable {
    public var kind: PageKind
    /// "Step 2 of 4", "Frame", "Part 3 of 9".
    public var kicker: String
    public var title: String
    /// The rest of the message after the heading line.
    public var body: String
    public var actions: [PageAction]
}

private let dash = #"\s+[—–-]\s+(.+)$"#

private struct Shape {
    let re: Regex<AnyRegexOutput>
    let kind: PageKind
    let kicker: ([String]) -> String

    init(_ head: String, _ kind: PageKind, _ kicker: @escaping ([String]) -> String) {
        re = try! Regex(head + dash)
        self.kind = kind
        self.kicker = kicker
    }
}

/// Each shape: its heading, its kind, and its kicker from the heading's captures.
nonisolated(unsafe) private let shapes: [Shape] = [
    Shape(#"^#\s+Frame"#, .frame) { _ in "Frame" },
    Shape(#"^#\s+Plan step (\d+)"#, .plan) { "Plan step \($0[1])" },
    Shape(#"^#\s+Plan complete"#, .planComplete) { _ in "Plan complete" },
    Shape(#"^#\s+Plan update"#, .planUpdate) { _ in "Plan update" },
    Shape(#"^#\s+Step (\d+) of (\d+)"#, .step) { "Step \($0[1]) of \($0[2])" },
    Shape(#"^#\s+Done"#, .done) { _ in "Done" },
    Shape(#"^#\s+File (\d+) of (\d+)"#, .file) { "File \($0[1]) of \($0[2])" },
    Shape(#"^#\s+Summary"#, .summary) { _ in "Summary" },
    Shape(#"^#\s+Evidence (\d+)"#, .evidence) { "Evidence \($0[1])" },
    Shape(#"^#\s+Fix"#, .fix) { _ in "Fix" },
    Shape(#"^#\s+Overview"#, .overview) { _ in "Overview" },
    Shape(#"^#\s+Part (\d+) of (\d+)"#, .part) { "Part \($0[1]) of \($0[2])" },
    Shape(#"^#\s+Switch to (Build|Review|Debug|Design)(, explaining as you go)?"#, .switch) { "Switch to \($0[1])" },
]

/// The page a message is, or nil when it is an ordinary message.
public func readPage(_ text: String) -> Page? {
    let trimmed = text.drop { $0.isWhitespace || $0.isNewline }
    guard trimmed.hasPrefix("#") else { return nil }
    let lines = trimmed.split(separator: "\n", maxSplits: 1, omittingEmptySubsequences: false)
    let line = lines[0].trimmingCharacters(in: .whitespaces)
    let rest = lines.count > 1 ? String(lines[1]) : ""
    for shape in shapes {
        guard let m = try? shape.re.firstMatch(in: line) else { continue }
        let caps = m.output.map { $0.substring.map(String.init) ?? "" }
        let title = (caps.last ?? "").trimmingCharacters(in: .whitespaces)
        return Page(kind: shape.kind, kicker: shape.kicker(caps), title: title, body: rest.trimmingCharacters(in: .whitespacesAndNewlines), actions: actions(shape.kind, caps))
    }
    return nil
}

private func actions(_ kind: PageKind, _ caps: [String]) -> [PageAction] {
    switch kind {
    case .step:
        // A Build step's two buttons answer the commit question at once, as the Mac's do.
        [
            PageAction(label: "Don't commit", reply: "Next. Don't commit this step.", primary: false),
            PageAction(label: "Commit, next", reply: "Next. Commit this step first.", primary: true),
        ]
    case .switch:
        [
            PageAction(label: "Not now", reply: nil, primary: false),
            PageAction(label: "Start \(caps[1])", reply: "Start \(caps[1])\(caps[2].isEmpty ? "" : ", explaining as you go").", primary: true),
        ]
    case .done:
        // The end of a Build: what the Mac's "What next?" offers that the phone can do by itself.
        [
            PageAction(label: "Review the changes", reply: nil, primary: false, go: .changes),
            PageAction(label: "Start something new", reply: nil, primary: true, go: .new),
        ]
    case .summary:
        []
    default:
        [PageAction(label: "Next", reply: "Next", primary: true)]
    }
}

/// Only the last page can be answered: an earlier one is history.
public func livePage(_ items: [Item], _ index: Int) -> Bool {
    for item in items[(index + 1)...].reversed() {
        switch item {
        case .user: return false
        case let .assistant(a) where readPage(a.text) != nil || readDeck(a.text) != nil: return false
        default: continue
        }
    }
    return true
}
