// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

public struct InsightsDone: Codable, Sendable, Hashable {
    public var added: Int
    /// The approvals answered (allowed or not), and how many of them on a phone.
    public var approvals: Int
    public var approvalsPhone: Int
    /// The project the user wrote in the most chats of, and how many (None: no chats).
    public var busiest: InsightsCount?
    /// The chats the user wrote in, per bar (the usage chart's hours or days): how many each hour or day had.
    public var chatBars: [Int]
    /// Chats the user wrote in.
    public var chats: Int
    /// The chats the user wrote in during the stretch before (None: no logs from then to compare with).
    public var chatsBefore: Int?
    /// The user's own commits, on any branch, and the lines they changed.
    public var commits: Int
    /// One sentence that answers "what did I get done?".
    public var headline: String
    /// Pull requests merged into the default branch (squash merges, by their "(#123)").
    public var merged: Int
    /// Commits per project, most first.
    public var projects: [InsightsShare]
    /// Tags made (releases).
    public var releases: Int
    public var removed: Int

    public init(added: Int, approvals: Int = 0, approvalsPhone: Int = 0, busiest: InsightsCount? = nil, chatBars: [Int] = [], chats: Int, chatsBefore: Int? = nil, commits: Int, headline: String, merged: Int, projects: [InsightsShare], releases: Int, removed: Int) {
        self.added = added
        self.approvals = approvals
        self.approvalsPhone = approvalsPhone
        self.busiest = busiest
        self.chatBars = chatBars
        self.chats = chats
        self.chatsBefore = chatsBefore
        self.commits = commits
        self.headline = headline
        self.merged = merged
        self.projects = projects
        self.releases = releases
        self.removed = removed
    }

    enum CodingKeys: String, CodingKey {
        case added
        case approvals
        case approvalsPhone = "approvals_phone"
        case busiest
        case chatBars = "chat_bars"
        case chats
        case chatsBefore = "chats_before"
        case commits
        case headline
        case merged
        case projects
        case releases
        case removed
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        added = try c.decode(Int.self, forKey: .added)
        approvals = try c.decodeIfPresent(Int.self, forKey: .approvals) ?? 0
        approvalsPhone = try c.decodeIfPresent(Int.self, forKey: .approvalsPhone) ?? 0
        busiest = try c.decodeIfPresent(InsightsCount.self, forKey: .busiest)
        chatBars = try c.decodeIfPresent([Int].self, forKey: .chatBars) ?? []
        chats = try c.decode(Int.self, forKey: .chats)
        chatsBefore = try c.decodeIfPresent(Int.self, forKey: .chatsBefore)
        commits = try c.decode(Int.self, forKey: .commits)
        headline = try c.decode(String.self, forKey: .headline)
        merged = try c.decode(Int.self, forKey: .merged)
        projects = try c.decode([InsightsShare].self, forKey: .projects)
        releases = try c.decode(Int.self, forKey: .releases)
        removed = try c.decode(Int.self, forKey: .removed)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(added, forKey: .added)
        try c.encode(approvals, forKey: .approvals)
        try c.encode(approvalsPhone, forKey: .approvalsPhone)
        try c.encodeIfPresent(busiest, forKey: .busiest)
        try c.encode(chatBars, forKey: .chatBars)
        try c.encode(chats, forKey: .chats)
        try c.encodeIfPresent(chatsBefore, forKey: .chatsBefore)
        try c.encode(commits, forKey: .commits)
        try c.encode(headline, forKey: .headline)
        try c.encode(merged, forKey: .merged)
        try c.encode(projects, forKey: .projects)
        try c.encode(releases, forKey: .releases)
        try c.encode(removed, forKey: .removed)
    }
}
