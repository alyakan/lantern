// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// One piece of work. Every word is what git, GitHub or Linear said, cut short; the phone shows it and never sends it anywhere.
public struct RemoteWorkItem: Codable, Sendable, Hashable {
    public var at: Int?
    /// Its branch, as git or GitHub has it.
    public var branch: String?
    /// The chat open on the Mac in a folder on its branch: the one working on it, which the phone can open.
    public var chat: RemoteWorkChat?
    /// The Linear project it is the work of (the feature), and its issue's identifier.
    public var feature: String?
    /// ready (merged, waiting for a release) or done: several of a kind in one list fold into one line.
    public var fold: String?
    public var issue: String?
    /// Its Linear issue's page, beside `url` (which is the pull request's when it has one): both are offered on its details.
    public var issueUrl: String?
    /// What Request::WorkStep names.
    public var key: String
    /// One quiet line. A time in it is `{ago}`, which the phone fills from `at` (so a line doesn't change every minute).
    public var meta: String
    public var next: RemoteWorkNext?
    public var number: Int?
    /// The repository's short name.
    public var repo: String
    /// Changes when it moves on: a step is asked for with the sig it was shown with, and refused if it moved.
    public var sig: String
    /// Where it sits in a stack of pull requests.
    public var stack: RemoteWorkStack?
    /// issue, local, pr, checks, review, merge or release: where its path is.
    public var stage: String
    /// Only a next step, not listed under where things stand.
    public var stepOnly: Bool
    public var title: String
    /// bad, wait, you, move, local, todo, ready or done: its colour.
    public var tone: String
    /// The pull request's or issue's page: an https link on github.com or linear.app, nothing else.
    public var url: String?
    /// Where it is, in a few words ("Checks failing").
    public var word: String

    public init(at: Int? = nil, branch: String? = nil, chat: RemoteWorkChat? = nil, feature: String? = nil, fold: String? = nil, issue: String? = nil, issueUrl: String? = nil, key: String, meta: String, next: RemoteWorkNext? = nil, number: Int? = nil, repo: String, sig: String, stack: RemoteWorkStack? = nil, stage: String, stepOnly: Bool, title: String, tone: String, url: String? = nil, word: String) {
        self.at = at
        self.branch = branch
        self.chat = chat
        self.feature = feature
        self.fold = fold
        self.issue = issue
        self.issueUrl = issueUrl
        self.key = key
        self.meta = meta
        self.next = next
        self.number = number
        self.repo = repo
        self.sig = sig
        self.stack = stack
        self.stage = stage
        self.stepOnly = stepOnly
        self.title = title
        self.tone = tone
        self.url = url
        self.word = word
    }

    enum CodingKeys: String, CodingKey {
        case at
        case branch
        case chat
        case feature
        case fold
        case issue
        case issueUrl = "issue_url"
        case key
        case meta
        case next
        case number
        case repo
        case sig
        case stack
        case stage
        case stepOnly = "step_only"
        case title
        case tone
        case url
        case word
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        at = try c.decodeIfPresent(Int.self, forKey: .at)
        branch = try c.decodeIfPresent(String.self, forKey: .branch)
        chat = try c.decodeIfPresent(RemoteWorkChat.self, forKey: .chat)
        feature = try c.decodeIfPresent(String.self, forKey: .feature)
        fold = try c.decodeIfPresent(String.self, forKey: .fold)
        issue = try c.decodeIfPresent(String.self, forKey: .issue)
        issueUrl = try c.decodeIfPresent(String.self, forKey: .issueUrl)
        key = try c.decode(String.self, forKey: .key)
        meta = try c.decode(String.self, forKey: .meta)
        next = try c.decodeIfPresent(RemoteWorkNext.self, forKey: .next)
        number = try c.decodeIfPresent(Int.self, forKey: .number)
        repo = try c.decode(String.self, forKey: .repo)
        sig = try c.decode(String.self, forKey: .sig)
        stack = try c.decodeIfPresent(RemoteWorkStack.self, forKey: .stack)
        stage = try c.decode(String.self, forKey: .stage)
        stepOnly = try c.decode(Bool.self, forKey: .stepOnly)
        title = try c.decode(String.self, forKey: .title)
        tone = try c.decode(String.self, forKey: .tone)
        url = try c.decodeIfPresent(String.self, forKey: .url)
        word = try c.decode(String.self, forKey: .word)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(at, forKey: .at)
        try c.encodeIfPresent(branch, forKey: .branch)
        try c.encodeIfPresent(chat, forKey: .chat)
        try c.encodeIfPresent(feature, forKey: .feature)
        try c.encodeIfPresent(fold, forKey: .fold)
        try c.encodeIfPresent(issue, forKey: .issue)
        try c.encodeIfPresent(issueUrl, forKey: .issueUrl)
        try c.encode(key, forKey: .key)
        try c.encode(meta, forKey: .meta)
        try c.encodeIfPresent(next, forKey: .next)
        try c.encodeIfPresent(number, forKey: .number)
        try c.encode(repo, forKey: .repo)
        try c.encode(sig, forKey: .sig)
        try c.encodeIfPresent(stack, forKey: .stack)
        try c.encode(stage, forKey: .stage)
        try c.encode(stepOnly, forKey: .stepOnly)
        try c.encode(title, forKey: .title)
        try c.encode(tone, forKey: .tone)
        try c.encodeIfPresent(url, forKey: .url)
        try c.encode(word, forKey: .word)
    }
}
