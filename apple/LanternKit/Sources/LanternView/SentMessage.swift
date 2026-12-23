/// What your own bubble draws of a message, worked out once per message: the chat's rows are drawn over and over.
public struct SentMessage: Sendable {
    public struct Piece: Sendable {
        public let part: MessagePart
        /// Words too long for the chat: a card with `firstLines` in it.
        public let long: Bool
        public let firstLines: String
        /// Code: what its card shows.
        public let preview: CodePreview?
        /// How much of it there is, said on a long card and on code.
        public let size: String
    }

    public let pieces: [Piece]
    /// Words alone, as one bubble.
    public var plain: Bool {
        guard pieces.count == 1, case .prose = pieces[0].part else { return false }
        return true
    }
}

/// A long message's first lines, its list markers drawn as they are in a short one.
private func firstLines(_ words: String) -> String {
    let first = previewOf(words, lines: 5)
    guard let lines = bubbleLines(first) else { return first }
    return lines.map { line in
        switch line {
        case let .words(words): words
        case let .item(marker, words, _, _, _): "\(marker) \(words)"
        }
    }.joined(separator: "\n")
}

public func sentMessage(_ text: String) -> SentMessage {
    SentMessage(pieces: messageParts(text).map { part in
        switch part {
        case let .prose(words):
            let long = isLongMessage(words)
            return .init(part: part, long: long, firstLines: long ? firstLines(words) : "", preview: nil, size: long ? sizeOf(words) : "")
        case let .code(code):
            return .init(part: part, long: false, firstLines: "", preview: codePreview(code.text), size: sizeOf(code.text))
        }
    })
}

/// Makes a value for a text once and keeps it, up to `limit` of them.
@MainActor public final class Memo<Value> {
    private var kept: [String: Value] = [:]
    private let limit: Int
    private let make: (String) -> Value

    public init(limit: Int, make: @escaping (String) -> Value) {
        self.limit = limit
        self.make = make
    }

    public func callAsFunction(_ key: String) -> Value {
        if let value = kept[key] { return value }
        let value = make(key)
        if kept.count >= limit { kept.removeAll() }
        kept[key] = value
        return value
    }
}

@MainActor public let sentMessages = Memo<SentMessage>(limit: 300, make: sentMessage)
