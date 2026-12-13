// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// One row: a pull request, or a stack of them (`rungs` set) that opens to its pull requests.
public struct RemotePullRow: Codable, Sendable, Hashable {
    public var base: String?
    public var comments: Int
    /// A stack's: whether it can merge as one, and what stops it.
    public var headline: RemotePullHeadline?
    public var key: String
    /// The meta line's parts: "#138", "by @grace", "updated 1h ago".
    public var meta: [String]
    /// A stack's ticket's own title (from Linear), when known.
    public var name: String?
    /// A stack's pull requests, top first, down to the branch it merges into (`base`).
    public var rungs: [RemotePullRung]
    /// The step the row's button does, when there is one.
    public var step: RemotePullStep?
    /// A stack's steps, shown when it is opened.
    public var steps: [RemotePullStep]
    /// The pull request's title, or a stack's ticket.
    public var title: String
    public var tone: String
    /// GitHub's page for a pull request (https://github.com/… only); None for a stack.
    public var url: String?
    /// Where it stands ("Checks failing", "3 threads waiting on you"), and its tone: "bad", "you", "wait", "ready" or "quiet".
    public var word: String

    public init(base: String? = nil, comments: Int, headline: RemotePullHeadline? = nil, key: String, meta: [String], name: String? = nil, rungs: [RemotePullRung], step: RemotePullStep? = nil, steps: [RemotePullStep], title: String, tone: String, url: String? = nil, word: String) {
        self.base = base
        self.comments = comments
        self.headline = headline
        self.key = key
        self.meta = meta
        self.name = name
        self.rungs = rungs
        self.step = step
        self.steps = steps
        self.title = title
        self.tone = tone
        self.url = url
        self.word = word
    }

    enum CodingKeys: String, CodingKey {
        case base
        case comments
        case headline
        case key
        case meta
        case name
        case rungs
        case step
        case steps
        case title
        case tone
        case url
        case word
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        base = try c.decodeIfPresent(String.self, forKey: .base)
        comments = try c.decode(Int.self, forKey: .comments)
        headline = try c.decodeIfPresent(RemotePullHeadline.self, forKey: .headline)
        key = try c.decode(String.self, forKey: .key)
        meta = try c.decode([String].self, forKey: .meta)
        name = try c.decodeIfPresent(String.self, forKey: .name)
        rungs = try c.decode([RemotePullRung].self, forKey: .rungs)
        step = try c.decodeIfPresent(RemotePullStep.self, forKey: .step)
        steps = try c.decode([RemotePullStep].self, forKey: .steps)
        title = try c.decode(String.self, forKey: .title)
        tone = try c.decode(String.self, forKey: .tone)
        url = try c.decodeIfPresent(String.self, forKey: .url)
        word = try c.decode(String.self, forKey: .word)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(base, forKey: .base)
        try c.encode(comments, forKey: .comments)
        try c.encodeIfPresent(headline, forKey: .headline)
        try c.encode(key, forKey: .key)
        try c.encode(meta, forKey: .meta)
        try c.encodeIfPresent(name, forKey: .name)
        try c.encode(rungs, forKey: .rungs)
        try c.encodeIfPresent(step, forKey: .step)
        try c.encode(steps, forKey: .steps)
        try c.encode(title, forKey: .title)
        try c.encode(tone, forKey: .tone)
        try c.encodeIfPresent(url, forKey: .url)
        try c.encode(word, forKey: .word)
    }
}
