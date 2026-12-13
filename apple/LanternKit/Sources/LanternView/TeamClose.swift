import LanternProtocol

/// "3 uncommitted files and 2 commits that aren't merged"; nil when nothing is lost.
public func lostWords(uncommitted: Int, commits: Int) -> String? {
    let files = uncommitted > 0 ? "\(uncommitted) uncommitted file\(uncommitted == 1 ? "" : "s")" : nil
    let merged = commits > 0 ? (commits == 1 ? "1 commit that isn't merged" : "\(commits) commits that aren't merged") : nil
    let both = [files, merged].compactMap(\.self).joined(separator: " and ")
    return both.isEmpty ? nil : both
}

public struct TeamCloseQuestion: Equatable, Sendable {
    public var heading: String
    public var body: String
    /// What is thrown away, in words, when anything is.
    public var lost: String?
    /// The button that closes it.
    public var yes: String

    public init(heading: String, body: String, lost: String?, yes: String) {
        self.heading = heading
        self.body = body
        self.lost = lost
        self.yes = yes
    }
}

/// The question, as the Mac's sidebar asks it: a thread is stopped, its worktree and branch removed and the chat that started it
/// told; a chat with threads closes with each of them. What would be thrown away is said, and the button says it is thrown away.
public func teamCloseQuestion(_ kind: TeamKind, title: String, check: RemoteCloseCheck) -> TeamCloseQuestion {
    let lost = lostWords(uncommitted: check.agents.reduce(0) { $0 + $1.uncommitted }, commits: check.agents.reduce(0) { $0 + $1.unmergedCommits })
    switch kind {
    case .agent:
        let own = check.agents.first?.worktree ?? true
        let body = own
            ? "“\(title)” stops, its worktree and branch are removed, and the chat that started it is told."
            : "“\(title)” stops and the chat that started it is told. It works in that chat's folder, so nothing is removed."
        return TeamCloseQuestion(heading: "Close this thread?", body: body, lost: lost.map { "It has \($0). Closing it throws that away for good." },
                                 yes: lost == nil ? "Close thread" : "Discard work and close")
    case .lead:
        let n = check.agents.count
        let body = n == 0
            ? "“\(title)” closes on your Mac too. Its conversation stays in History there."
            : "“\(title)” and its \(n == 1 ? "thread" : "\(n) threads") close on your Mac. Each thread's worktree and branch are removed."
        let heading = n == 0 ? "Close the chat?" : "Close the chat and its \(n == 1 ? "1 thread" : "\(n) threads")?"
        return TeamCloseQuestion(heading: heading, body: body,
                                 lost: lost.map { "\(n == 1 ? "It has" : "Between them they have") \($0). Closing \(n == 1 ? "it" : "them") throws that away for good." },
                                 yes: lost == nil ? (n == 0 ? "Close chat" : "Close chat and threads") : "Discard work and close all")
    }
}

/// What saying yes agrees to lose, agent by agent: exactly what the question showed.
public func agreedOf(_ check: RemoteCloseCheck) -> [String: RemoteAgreed] {
    Dictionary(check.agents.map { ($0.slot, RemoteAgreed(uncommitted: $0.uncommitted, unmergedCommits: $0.unmergedCommits)) }, uniquingKeysWith: { a, _ in a })
}
