import Foundation
import LanternProtocol
import LanternSync

// A chat's highlights page: one entry for each reply that ended a turn, made from what the chat already holds, and only when the page
// asks. A reply's card is Claude's own (the Mac sends it); without one the entry has the reply's first sentence and nothing is guessed.

/// One reply, as the highlights page shows it.
public struct HighlightPage: Equatable, Sendable, Identifiable {
    /// The reply's id (its row in the chat is "a-" and this): the same while it streams and after.
    public var id: String
    /// When its reply came, in ms. Nil where the Mac doesn't know.
    public var at: Int?
    /// What the user last asked before it, on one line, without Lantern's notes; "" when no words of theirs are loaded.
    public var asked: String
    public var headline: String
    /// Without a card: the words that come after the headline, as plain ones, cut to a few lines; "" with one, or when there are none.
    public var next: String
    /// What the card says under its headline, in Claude's own words; empty without a card.
    public var lines: [HighlightLine]
    /// How many lines the card had no place for.
    public var more: Int
    /// The whole reply, in Markdown ("" for a moment, when its card has come ahead of its words).
    public var whole: String
    /// The blocks it was said in, to draw it whole with its widgets.
    public var replies: [AssistantItem]
    /// Its words are still coming.
    public var streaming: Bool
    /// Claude wrote the card: `headline` and `lines` are its own.
    public var written: Bool

    public init(id: String, at: Int?, asked: String, headline: String, next: String = "", lines: [HighlightLine], more: Int, whole: String, replies: [AssistantItem] = [], streaming: Bool, written: Bool) {
        self.id = id
        self.at = at
        self.asked = asked
        self.headline = headline
        self.next = next
        self.lines = lines
        self.more = more
        self.whole = whole
        self.replies = replies
        self.streaming = streaming
        self.written = written
    }
}

/// The pages of a chat, oldest first: at most `most` of them, the newest. A page is what Claude said at a turn's end, never a remark
/// it made before a step. Only the replies that become pages are read.
public func highlightPages(_ view: ChatView, most: Int) -> [HighlightPage] {
    guard most > 0 else { return [] }
    return replies(view.items).all.suffix(most).map { page($0, nil) }
}

/// What replies open with, kept while the page is open: reading them all again for every word that streams in is a waste.
public final class HighlightMemo {
    fileprivate var openings: [String: (whole: String, said: (headline: String, next: String))] = [:]
    /// How many replies were read (for its test).
    private(set) var reads = 0

    public init() {}

    fileprivate func opening(_ id: String, _ whole: String) -> (headline: String, next: String) {
        if let kept = openings[id], kept.whole == whole { return kept.said }
        reads += 1
        let said = LanternView.opening(whole)
        openings[id] = (whole, said)
        return said
    }
}

/// What the highlights page shows: the replies there are to read, and, while Claude works on the next, what it was asked.
public struct HighlightDeck: Equatable, Sendable {
    public var pages: [HighlightPage]
    /// Nil once there is a reply to read, or with nothing going on.
    public var underway: Underway?

    /// A turn with nothing to read yet.
    public struct Underway: Equatable, Sendable {
        /// What the user asked, on one line; "" when the turn is not about words of theirs.
        public var asked: String
        /// When, in ms.
        public var at: Int?

        public init(asked: String, at: Int?) {
            self.asked = asked
            self.at = at
        }
    }
}

/// `highlightPages`, held still while the chat works: what Claude says on its way may be a remark before its next step, so it is
/// no page until the turn is over, unless Claude wrote its card.
public func highlightDeck(_ view: ChatView, working: Bool, most: Int, memo: HighlightMemo? = nil) -> HighlightDeck {
    var found = replies(view.items)
    guard working, found.going else { return HighlightDeck(pages: found.all.suffix(max(0, most)).map { page($0, memo) }, underway: nil) }
    if let open = found.open, open.parts.contains(where: { $0.highlights != nil }) {
        return HighlightDeck(pages: found.all.suffix(max(0, most)).map { page($0, memo) }, underway: nil)
    }
    found.open = nil
    return HighlightDeck(pages: found.all.suffix(max(0, most)).map { page($0, memo) }, underway: .init(asked: found.message.map(askedLine) ?? "", at: found.at))
}

private struct Found {
    /// The replies of turns that are over.
    var done: [Reply]
    /// What was said since the last step of the turn that isn't.
    var open: Reply?
    /// Something came after the last turn's end: the next one is going.
    var going: Bool
    /// The message the last turn answers, unless it answers a hook.
    var message: UserItem?
    var at: Int?

    var all: [Reply] { done + (open.map { [$0] } ?? []) }
}

/// What was said at a turn's end (in one block or several), and the message it followed.
private struct Reply {
    var parts: [AssistantItem]
    var message: UserItem?
}

private func replies(_ items: [Item]) -> Found {
    var out: [Reply] = []
    var said: [AssistantItem] = []
    var message: UserItem?
    var at: Int?
    var hook = false
    var going = false
    // A turn ends at its end or (a chat replayed from its transcript has no turn ends) at the next message.
    func close() {
        if said.contains(where: { $0.highlights != nil || $0.text.contains { !$0.isWhitespace } || replySegments($0) != nil }) {
            out.append(Reply(parts: said, message: message))
        }
        said = []
    }
    for item in items {
        switch item {
        case let .user(u):
            close()
            hook = false
            going = true
            at = u.at
            // A message that is only Lantern's own notes asks nothing: what the user asked stays the one before.
            if u.images > 0 || !ownWords(u.text).isEmpty { message = u }
        case .turn:
            close()
            hook = false
            going = false
        // What a post-hook makes Claude say answers the hook, not the user (the timeline keeps it apart too).
        case .hook:
            close()
            hook = true
            going = true
        case .step:
            // What was said before a step is a remark, unless Claude gave it a card: that is the reply, whatever it still did after.
            said.removeAll { $0.highlights == nil }
            going = true
        case let .assistant(a):
            // A second card in the same turn takes the first one's place.
            if a.highlights != nil, said.contains(where: { $0.highlights != nil }) { said = [] }
            if !hook { said.append(a) }
            going = true
        case .prompt, .desktop, .shell, .compact:
            break
        }
    }
    let over = out.count
    close()
    return Found(done: Array(out.prefix(over)), open: out.count > over ? out.last : nil, going: going, message: hook ? nil : message, at: hook ? nil : at)
}

private func askedLine(_ message: UserItem) -> String { clip(oneLine(ownWords(message.text)), 200) }

private func page(_ reply: Reply, _ memo: HighlightMemo?) -> HighlightPage {
    let card = reply.parts.lazy.compactMap(\.highlights).first
    let whole = reply.parts.map(\.text).filter { !$0.isEmpty }.joined(separator: "\n\n")
    let id = reply.parts[0].id
    let said = card != nil ? (headline: "", next: "") : memo?.opening(id, whole) ?? opening(whole)
    return HighlightPage(
        id: id,
        // When the reply came, not when it was asked for.
        at: reply.parts.compactMap(\.at).max(),
        asked: reply.message.map(askedLine) ?? "",
        // A drawing with no words has none to make a headline of.
        headline: card?.headline ?? (whole.isEmpty && reply.parts.contains { replySegments($0) != nil } ? "A drawing" : said.headline),
        next: said.next,
        // A coordinator's card may have more lines of what is done than a page has room for: they come last.
        lines: Array((card?.lines ?? []).filter { ($0.kind != .ask && $0.kind != .todo) || !saysNothing($0.text) }.prefix(3)),
        more: card?.more ?? 0,
        whole: whole,
        replies: reply.parts,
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
    while rest.hasPrefix("[Lantern: ") || rest.hasPrefix("[Lantern note:") {
        // A "note:" (files put back, a moved folder, cleared build output) ends at the first blank line, as on the Mac.
        // Instructions run over paragraphs and say where they end; another note ends with the "]" that ends its paragraph.
        let end = rest.hasPrefix("[Lantern note:") ? rest.range(of: "\n\n") : rest.range(of: "(end of Lantern's note)]") ?? rest.range(of: "]\n\n")
        if let end {
            rest = String(rest[end.upperBound...]).trimmingCharacters(in: .whitespacesAndNewlines)
        } else {
            return rest.hasSuffix("]") ? "" : rest
        }
    }
    return rest
}

/// A reply's first sentence (with the one after it, when it is only a few words) and what follows, as plain words. A heading, a code
/// block or a table speaks for it only when it has no sentence.
private func opening(_ markdown: String) -> (headline: String, next: String) {
    var heading: String?
    var other: String?
    var prose: [String] = []
    for block in parseMarkdown(markdown) {
        switch block {
        case let .paragraph(spans), let .quote(spans):
            prose.append(oneLine(words(spans)))
        case let .list(list):
            prose += list.items.map { oneLine(words($0)) }
        case let .heading(_, spans):
            heading = heading ?? words(spans)
        case let .code(code):
            other = other ?? code.text.split(separator: "\n").first { $0.contains { !$0.isWhitespace } }.map(String.init)
        case let .table(table):
            other = other ?? table.head.map(words).joined(separator: " · ")
        case .rule:
            break
        }
        // Enough for the headline and what follows it: the rest of a long reply isn't read.
        if prose.reduce(0, { $0 + $1.count }) > 700 { break }
    }
    prose.removeAll(where: \.isEmpty)
    guard let first = prose.first else { return (clip(sentence(oneLine(heading ?? other ?? "")), 200), "") }
    var headline = sentence(first)
    var left = first.dropFirst(headline.count).trimmingCharacters(in: .whitespaces)
    if headline.count < 20, !left.isEmpty {
        let more = sentence(left)
        if more.count <= 130 {
            headline += " " + more
            left = left.dropFirst(more.count).trimmingCharacters(in: .whitespaces)
        }
    }
    let next = ([left] + prose.dropFirst()).filter { !$0.isEmpty }.joined(separator: "\n")
    return (clip(headline, 200), clip(next, 170))
}

/// What spans read as, with none of the marks inside their marks.
private func words(_ spans: [Span]) -> String {
    spans.map { span in
        switch span {
        case let .bold(text, inner), let .italic(text, inner), let .strike(text, inner), let .link(text, _, inner), let .file(text, _, _, inner):
            inner.map(words) ?? text
        case let .text(text), let .code(text), let .thread(text, _):
            text
        }
    }.joined()
}

/// The first sentence of a line.
private func sentence(_ line: String) -> String {
    var first = line
    line.enumerateSubstrings(in: line.startIndex..., options: .bySentences) { found, _, _, stop in
        if let found { first = found.trimmingCharacters(in: .whitespaces) }
        stop = true
    }
    return first
}

// MARK: What waits on you

/// What the page says a chat waits on you for.
public struct HighlightAsk: Equatable, Sendable {
    /// Whose it is: a thread's title, nil for the chat's own.
    public var from: String?
    /// The question, or what it wants to do.
    public var text: String
    /// What Claude says about an approval, cut to a few lines; "" for anything else (its command or file is read where it is answered).
    public var why: String
    /// The thread's card this is, for what its button does; nil for the chat's own, which is answered in the box's place.
    public var thread: ThreadAsk?

    public init(from: String?, text: String, why: String = "", thread: ThreadAsk? = nil) {
        self.thread = thread
        self.from = from
        self.text = text
        self.why = why
    }
}

/// The one thing to answer first in chat `slot`: its own (the one docked in the box's place), then its threads'.
public func highlightAsk(_ chats: [RemoteChat], slot: String, view: ChatView?, waiting: [Waiting], now: Int) -> HighlightAsk? {
    if let own = view?.openPrompts.last {
        guard let approval = approvalOf(own.toolName, own.input) else { return HighlightAsk(from: nil, text: promptView(own.toolName, own.input).title) }
        // "send the build" is asked as "Send the build?".
        return HighlightAsk(from: nil, text: approval.action.prefix(1).uppercased() + approval.action.dropFirst() + "?", why: clip(oneLine(approval.why), 170))
    }
    return threadAsksOf(chats, lead: slot, now: now, waiting: waiting).first.map { HighlightAsk(from: $0.kicker, text: $0.text, thread: $0) }
}
