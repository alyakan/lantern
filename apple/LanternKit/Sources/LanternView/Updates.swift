import Foundation
import LanternProtocol
import LanternSync

// A coordinator's update, as its chat draws it: one sentence, what is done and what needs the user, each line with the thread it is
// about. All of it is Claude's own card (see the Mac's highlights.rs); a reply without one stays a reply.

/// One line of an update.
public struct UpdateLine: Equatable, Sendable {
    public enum Kind: Equatable, Sendable { case done, ask, todo, problem }
    public var kind: Kind
    /// The thread it is about, by the name it has now; nil when it names none of this chat's.
    public var thread: String?
    public var text: String

    public init(kind: Kind, thread: String?, text: String) {
        self.kind = kind
        self.thread = thread
        self.text = text
    }
}

public struct UpdateRow: Equatable, Sendable {
    /// When the turn's last reply finished, when this is the row that says it.
    public var ended: Int? = nil
    public var item: AssistantItem
    public var headline: String
    /// Questions first, then what is the user's to do, then what is still open.
    public var needs: [UpdateLine]
    public var done: [UpdateLine]
    /// How many questions, to-dos and problems the card had no place for.
    public var more: Int
    /// The words say more than the card does.
    public var hasWords: Bool
    public var files: [String]
}

func updateOf(_ item: AssistantItem, threads: [String], files: [String]) -> UpdateRow? {
    guard let card = item.highlights else { return nil }
    let lines = card.lines.map { line in
        let (thread, text) = named(line.text, threads)
        let kind: UpdateLine.Kind = switch line.kind {
        case .ask: .ask
        case .todo: .todo
        case .problem: .problem
        default: .done
        }
        return UpdateLine(kind: kind, thread: thread, text: text)
    }
    return UpdateRow(item: item, headline: card.headline, needs: lines.filter { $0.kind != .done }, done: lines.filter { $0.kind == .done },
                     more: Int(card.more), hasWords: replySegments(item) != nil || item.text.contains { !$0.isWhitespace }, files: files)
}

/// The thread a line starts with ("Login form: 3 commits"), and the rest of the line. The longest name wins, as one may start another's.
private func named(_ line: String, _ threads: [String]) -> (String?, String) {
    for name in threads.sorted(by: { $0.count > $1.count }) where !name.isEmpty {
        guard let start = line.range(of: name, options: [.caseInsensitive, .anchored]) else { continue }
        let rest = line[start.upperBound...]
        guard let mark = rest.first(where: { $0 != " " }), ":–—".contains(mark) else { continue }
        let said = rest[rest.firstIndex(of: mark)!...].dropFirst().trimmingCharacters(in: .whitespaces)
        if !said.isEmpty { return (name, said) }
    }
    return (nil, line)
}
