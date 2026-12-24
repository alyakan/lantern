import Foundation
import LanternProtocol
import LanternSync

// A chat's highlights page: one entry for each reply that ended a turn, made from what the chat already holds, and only when the page
// asks. A reply's card is Claude's own (the Mac sends it); without one the entry has the reply's first sentence and nothing is guessed.

/// One reply, as the highlights page shows it.
public struct HighlightPage: Equatable, Sendable, Identifiable {
    /// The reply's id (its row in the chat is "a-" and this): the same while it streams and after.
    public var id: String
    /// When the message it followed was sent, in ms; nil when that message isn't loaded or says no time.
    public var at: Int?
    /// What the user last asked before it, on one line, without Lantern's notes; "" when no words of theirs are loaded.
    public var asked: String
    public var headline: String
    /// What the card says under its headline, in Claude's own words; empty without a card.
    public var lines: [HighlightLine]
    /// How many lines the card had no place for.
    public var more: Int
    /// The whole reply, in Markdown ("" for a moment, when its card has come ahead of its words).
    public var whole: String
    /// Its words are still coming.
    public var streaming: Bool
    /// Claude wrote the card: `headline` and `lines` are its own.
    public var written: Bool

    public init(id: String, at: Int?, asked: String, headline: String, lines: [HighlightLine], more: Int, whole: String, streaming: Bool, written: Bool) {
        self.id = id
        self.at = at
        self.asked = asked
        self.headline = headline
        self.lines = lines
        self.more = more
        self.whole = whole
        self.streaming = streaming
        self.written = written
    }
}

/// The pages of a chat, oldest first: at most `most` of them, the newest. A page is what Claude said at a turn's end, never a remark
/// it made before a step. Only the replies that become pages are read.
public func highlightPages(_ view: ChatView, most: Int) -> [HighlightPage] {
    guard most > 0 else { return [] }
    return replies(view.items).suffix(most).map(page)
}

/// What was said at a turn's end (in one block or several), and the message it followed.
private struct Reply {
    var parts: [AssistantItem]
    var message: UserItem?
    var at: Int?
}

private func replies(_ items: [Item]) -> [Reply] {
    var out: [Reply] = []
    var said: [AssistantItem] = []
    var message: UserItem?
    var at: Int?
    var hook = false
    // A turn ends at its end or (a chat replayed from its transcript has no turn ends) at the next message.
    func close() {
        if said.contains(where: { $0.highlights != nil || $0.text.contains { !$0.isWhitespace } }) {
            out.append(Reply(parts: said, message: message, at: at))
        }
        said = []
    }
    for item in items {
        switch item {
        case let .user(u):
            close()
            hook = false
            at = u.at
            // A message that is only Lantern's own notes asks nothing: what the user asked stays the one before.
            if u.images > 0 || !ownWords(u.text).isEmpty { message = u }
        case .turn:
            close()
            hook = false
        // What a post-hook makes Claude say answers the hook, not the user (the timeline keeps it apart too).
        case .hook:
            close()
            hook = true
        case .step:
            said = []
        case let .assistant(a):
            if !hook { said.append(a) }
        case .prompt, .desktop, .shell, .compact:
            break
        }
    }
    close()
    return out
}

private func page(_ reply: Reply) -> HighlightPage {
    let card = reply.parts.lazy.compactMap(\.highlights).first
    let whole = reply.parts.map(\.text).filter { !$0.isEmpty }.joined(separator: "\n\n")
    return HighlightPage(
        id: reply.parts[0].id,
        at: reply.at,
        asked: reply.message.map { clip(oneLine(ownWords($0.text)), 200) } ?? "",
        headline: card?.headline ?? opening(whole),
        lines: card?.lines ?? [],
        more: card?.more ?? 0,
        whole: whole,
        streaming: reply.parts.contains(where: \.streaming),
        written: card != nil
    )
}

private func oneLine(_ text: String) -> String {
    text.split(whereSeparator: \.isWhitespace).joined(separator: " ")
}

/// A message without the notes Lantern put in front of it.
private func ownWords(_ text: String) -> String {
    if let split = threadNotes(text) { return split.rest ?? "" }
    var rest = text.trimmingCharacters(in: .whitespacesAndNewlines)
    while rest.hasPrefix("[Lantern: ") {
        // Instructions run over paragraphs and say where they end; a short note ends with the "]" that ends its paragraph.
        if let end = rest.range(of: "(end of Lantern's note)]") ?? rest.range(of: "]\n\n") {
            rest = String(rest[end.upperBound...]).trimmingCharacters(in: .whitespacesAndNewlines)
        } else {
            return rest.hasSuffix("]") ? "" : rest
        }
    }
    return rest
}

/// A reply's first sentence, as plain words. A heading, a code block or a table speaks for it only when it has no sentence.
private func opening(_ markdown: String) -> String {
    var heading: String?
    var other: String?
    for block in parseMarkdown(markdown) {
        switch block {
        case let .paragraph(spans), let .quote(spans):
            return sentence(words(spans))
        case let .list(list):
            if let first = list.items.first { return sentence(words(first)) }
        case let .heading(_, spans):
            heading = heading ?? words(spans)
        case let .code(code):
            other = other ?? code.text.split(separator: "\n").first { $0.contains { !$0.isWhitespace } }.map(String.init)
        case let .table(table):
            other = other ?? table.head.map(words).joined(separator: " · ")
        case .rule:
            break
        }
    }
    return sentence(heading ?? other ?? "")
}

/// What spans read as, with none of the marks inside their marks.
private func words(_ spans: [Span]) -> String {
    spans.map { span in
        switch span {
        case let .bold(text, inner), let .italic(text, inner), let .strike(text, inner), let .link(text, _, inner), let .file(text, _, _, inner):
            inner.map(words) ?? text
        case let .text(text), let .code(text):
            text
        }
    }.joined()
}

private func sentence(_ text: String) -> String {
    let line = oneLine(text)
    var first = line
    line.enumerateSubstrings(in: line.startIndex..., options: .bySentences) { found, _, _, stop in
        if let found { first = found.trimmingCharacters(in: .whitespaces) }
        stop = true
    }
    return clip(first, 200)
}
