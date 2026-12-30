import Foundation
import LanternProtocol

// A thread's story header and its Ready to merge sheet, from what the Mac says of the thread (`RemoteThreadStory`): the words
// and numbers they show, worked out here so they can be tested.

/// One step of the thread's own checklist.
public struct StoryStep: Equatable, Identifiable, Sendable {
    public enum State: Equatable, Sendable { case done, current, pending }
    public var id: Int
    public let text: String
    public let state: State
}

/// A line of test counts: "cargo 2110 passed", "vitest 40 passed, 2 failed".
public struct StoryTests: Equatable, Sendable {
    public let text: String
    public let failed: Bool
}

/// What a thread's header over its conversation shows.
public struct StoryHeader: Equatable, Sendable {
    public let goal: String
    /// "Started 14 min ago", when the Mac knows.
    public let started: String?
    public let model: String?
    public let branch: String?
    public let steps: [StoryStep]
    /// "3 of 5 steps", for a thread with a checklist.
    public let stepsLine: String?
    public let tests: [StoryTests]
    /// "3 files · +41 −7", when git could say.
    public let changes: String?
    /// The ids of its newest pictures, newest first.
    public let pictures: [String]
}

public func storyHeaderOf(_ s: RemoteThreadStory, now: Int) -> StoryHeader {
    // The first step not done is the one it is on, unless the Mac marked one in progress.
    let marked = s.steps.firstIndex { $0.status == "in_progress" }
    let firstOpen = s.steps.firstIndex { $0.status != "completed" }
    let current = marked ?? firstOpen
    let steps = s.steps.enumerated().map { i, t in
        StoryStep(id: i, text: (t.status == "in_progress" && !t.activeForm.isEmpty ? t.activeForm : t.content),
                  state: t.status == "completed" ? .done : i == current ? .current : .pending)
    }
    return StoryHeader(
        goal: s.goal,
        started: s.startedMs.map { "Started \(storyAgo($0, now: now))" },
        model: s.model.flatMap { $0.isEmpty ? nil : modelName($0) },
        branch: s.branch,
        steps: steps,
        // The very count the checklist line over the box shows (planOf), so the two never differ.
        stepsLine: s.steps.isEmpty ? nil : "\(planOf(s.steps).count) steps",
        tests: s.tests.compactMap(testsLine),
        changes: changesLine(s),
        pictures: s.images.map(\.id)
    )
}

/// "Started 14 min ago" without the "Started": how long since `ms`.
func storyAgo(_ ms: Int, now: Int) -> String {
    let minutes = max(0, now - ms) / 60000
    if minutes < 1 { return "just now" }
    if minutes < 60 { return "\(minutes) min ago" }
    let hours = minutes / 60
    if hours < 24 { return "\(hours) h ago" }
    return "\(hours / 24) d ago"
}

/// "claude-sonnet-5-5" as "Sonnet 5.5"; a name it doesn't know stays as it is. A date in the id is left out, and a bracketed
/// suffix stays after the name ("claude-opus-5-6[1m]" is "Opus 5.6 [1m]"), as the Mac's `modelLabel` writes it.
public func modelName(_ id: String) -> String {
    let bracket = id.hasSuffix("]") ? id.lastIndex(of: "[") : nil
    let parts = id[..<(bracket ?? id.endIndex)].split(separator: "-").map(String.init)
    guard parts.count >= 2, parts[0] == "claude", let family = parts.dropFirst().first(where: { ["fable", "opus", "sonnet", "haiku"].contains($0) }) else { return id }
    let digits = parts.filter { $0.allSatisfy(\.isNumber) && $0.count <= 2 }
    let name = "\(family.capitalized) \(digits.joined(separator: "."))".trimmingCharacters(in: .whitespaces)
    return bracket.map { "\(name) \(id[$0...])" } ?? name
}

/// A run's counts, or nil for a run that counted nothing (no tests ran yet: "swift 0 passed" says nothing).
func testsLine(_ t: RemoteThreadTests) -> StoryTests? {
    if t.passed == 0, t.failed == 0 { return nil }
    return StoryTests(text: t.failed > 0 ? "\(t.framework) \(t.passed) passed, \(t.failed) failed" : "\(t.framework) \(t.passed) passed", failed: t.failed > 0)
}

func changesLine(_ s: RemoteThreadStory) -> String? {
    guard let files = s.filesChanged else { return nil }
    return "\(files) \(files == 1 ? "file" : "files") · +\(s.added ?? 0) −\(s.removed ?? 0)"
}

extension MergeConfirm {
    init?(wire: String) {
        switch wire {
        case "running": self = .running
        case "failed": self = .failed
        default: return nil
        }
    }
}

/// What Lantern's own test run says, in a line; nil when it never ran.
func ownTestsLine(_ t: RemoteMergeTests) -> StoryTests? {
    if t.running { return StoryTests(text: "Lantern's tests are running…", failed: false) }
    guard let last = t.last else { return nil }
    let old = t.stale ? " (out of date: the branch changed since)" : ""
    switch last {
    case "passed":
        return StoryTests(text: "Lantern's run: \(t.passed.map { "\($0) passed" } ?? "passed")\(old)", failed: false)
    case "timed_out":
        return StoryTests(text: "Lantern's run timed out\(old)", failed: !t.stale)
    default:
        return StoryTests(text: "Lantern's run: \(t.failed.map { "\($0) failed" } ?? "failed")\(old)", failed: !t.stale)
    }
}

/// "4.2 GB", "310 MB", "12 KB": sizes as a person says them.
public func bytesText(_ n: Int) -> String {
    let units: [(Double, String)] = [(1_000_000_000, "GB"), (1_000_000, "MB"), (1_000, "KB")]
    for (size, name) in units where Double(n) >= size {
        let v = Double(n) / size
        return v >= 10 ? "\(Int(v.rounded())) \(name)" : String(format: "%.1f %@", v, name)
    }
    return "\(n) bytes"
}

/// What the Ready to merge sheet shows. Nil unless the thread's branch was proposed for merging.
public struct MergeSheet: Equatable, Sendable {
    public enum State: Equatable, Sendable { case open, merged, declined }
    public let state: State
    public let into: String
    /// What the coordinator says the branch does.
    public let summary: String
    /// "1 commit · 3 files · +41 −7".
    public let changes: String
    /// The first files, with their counts, and how many more there are.
    public let files: [MergeFile]
    public let moreFiles: Int
    /// Loose work that gets committed first: "2 files of loose work will be committed with it".
    public let loose: String?
    /// The counts the thread reported.
    public let tests: [StoryTests]
    /// Lantern's own run of the project's tests, as the Mac's merge card knows it: "Lantern's run: 12 passed", "still running…".
    public let ownTests: StoryTests?
    /// What the Mac's Merge button asks "merge anyway?" over (tests still running, or a run that failed on this very branch); the
    /// phone asks the same, and sends the answer with the merge.
    public let confirm: MergeConfirm?
    /// Names this proposal: the merge is refused if the coordinator proposed it again since.
    public let token: String
    public let pictures: [String]
    /// What the reviewer the coordinator asked found, when it said.
    public let verdict: String?
    /// After the merge: "Removing its worktree, branch and build folders frees about 4.2 GB."
    public let tidy: String?
}

public enum MergeConfirm: Equatable, Sendable {
    case running, failed

    /// The question put to the user.
    public var title: String {
        switch self {
        case .running: "Tests are still running. Merge anyway?"
        case .failed: "Tests failed. Merge anyway?"
        }
    }
}

public struct MergeFile: Equatable, Identifiable, Sendable {
    public var id: String { path }
    public let path: String
    public let added: Int
    public let removed: Int
}

private let filesShown = 6

public func mergeSheetOf(_ s: RemoteThreadStory) -> MergeSheet? {
    guard let m = s.merge else { return nil }
    let state: MergeSheet.State = m.state == "merged" ? .merged : m.state == "declined" ? .declined : .open
    let added = m.files.reduce(0) { $0 + $1.added }
    let removed = m.files.reduce(0) { $0 + $1.removed }
    let commits = "\(m.commits) \(m.commits == 1 ? "commit" : "commits")"
    let files = "\(m.files.count) \(m.files.count == 1 ? "file" : "files")"
    let tests = s.tests.compactMap(testsLine)
    let own = m.tests.flatMap(ownTestsLine)
    return MergeSheet(
        state: state, into: m.into, summary: m.summary,
        changes: "\(commits) · \(files) · +\(added) −\(removed)",
        files: m.files.prefix(filesShown).map { MergeFile(path: $0.path, added: $0.added, removed: $0.removed) },
        moreFiles: max(0, m.files.count - filesShown),
        loose: m.uncommitted > 0 ? "\(m.uncommitted) \(m.uncommitted == 1 ? "file" : "files") of loose work will be committed with it." : nil,
        tests: tests, ownTests: own, confirm: m.tests?.confirm.flatMap { MergeConfirm(wire: $0) }, token: m.token,
        pictures: s.images.map(\.id), verdict: m.verdict,
        tidy: state == .merged ? s.tidyBytes.map { "Removing its worktree, branch and build folders frees about \(bytesText($0))." } : nil
    )
}

/// Whether `now`, the story just read for the same slot, is still of the merged thread the sheet showed (`shown`), so tidying up
/// closes that one. A slot is given to another thread once Lantern restarted on the Mac, and so is a branch's name; an older Mac
/// names no thread, and then the branch has to do.
public func tidiesSameThread(_ shown: RemoteThreadStory, _ now: RemoteThreadStory) -> Bool {
    now.slot == shown.slot && now.thread == shown.thread && now.branch != nil && now.branch == shown.branch && now.merge?.state == "merged"
}
