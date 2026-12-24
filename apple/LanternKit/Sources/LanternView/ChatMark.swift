import Foundation
import LanternProtocol
import LanternSync

// The mark in the middle of a chat's bar: whether it moves, whether it carries the dot, and what the pill under it says and when.
// The drawing is the app's (Chat/Mark); what is decided is here, where it is tested.

/// How the mark stands. Two facts, not one state: a thread can work while another waits on you.
public struct ChatMark: Equatable, Sendable {
    /// The chat, or any of its threads, is at work: the flame is lit and moves.
    public let working: Bool
    /// The chat, or any of its threads, waits on you: a still dot.
    public let needsYou: Bool

    public init(working: Bool, needsYou: Bool) {
        self.working = working
        self.needsYou = needsYou
    }

    /// For VoiceOver, which reads the mark as one button: "Meal plan sync, working, needs you".
    public func spoken(title: String) -> String {
        let states = [working ? "working" : nil, needsYou ? "needs you" : nil].compactMap(\.self)
        return ([title] + (states.isEmpty ? ["resting"] : states)).joined(separator: ", ")
    }
}

/// How the mark of chat `slot` stands. What needs you is what has a card over the box (a question, a merge, a thread that stopped on
/// an error) or is asked in the chat itself. Without the Mac (`connected` false) nothing is known to be at work, so it rests.
public func chatMarkOf(_ chats: [RemoteChat], slot: String, view: ChatView?, waiting: [Waiting], connected: Bool, now: Int) -> ChatMark {
    guard let chat = chats.first(where: { $0.slot == slot }) else { return ChatMark(working: false, needsYou: false) }
    let own = chat.status == .needsYou || chat.autoPaused == true || (chat.status == .ended && chat.failed == true) || view?.openPrompts.isEmpty == false
    return ChatMark(
        working: connected && (chat.status == .working || threadsAtWork(chats, slot: slot, now: now) > 0),
        needsYou: own || !threadAsksOf(chats, lead: slot, now: now, waiting: waiting).isEmpty
    )
}

private func threadsAtWork(_ chats: [RemoteChat], slot: String, now: Int) -> Int {
    threadsOf(chats, lead: slot, now: now)?.groups.flatMap(\.rows).filter { $0.status == .working }.count ?? 0
}

// MARK: The pill

/// What the pill under the mark says: the step the chat is in, in Lantern's own words (never a command or a file), else how many of
/// its threads work; nil while nothing goes on.
public func pillWords(_ chats: [RemoteChat], slot: String, view: ChatView?, connected: Bool, now: Int) -> String? {
    guard connected, let chat = chats.first(where: { $0.slot == slot }) else { return nil }
    if chat.status == .working { return stepWords(view) }
    let threads = threadsAtWork(chats, slot: slot, now: now)
    return threads > 0 ? "\(plural(threads, "thread")) working" : nil
}

/// The pill's word for work with nothing more to say about it.
private let justWorking = "Working"

private func stepWords(_ view: ChatView?) -> String {
    guard let view else { return justWorking }
    switch view.items.last {
    case let .step(s) where !s.done:
        if s.name == "Bash", runsTests(s.summary) { return "Running tests" }
        return s.name.isEmpty ? justWorking : toolVerb(named: s.name)
    case let .assistant(a) where a.streaming:
        return "Writing"
    default:
        return view.thinking ? "Thinking" : justWorking
    }
}

nonisolated(unsafe) private let testRun = try! Regex(
    #"(^|[;&|]\s*|\s)((npm|pnpm|yarn|bun)( run)? test|cargo (nextest|test)|swift test|go test|vitest|jest|pytest|xcodebuild\b.*\stest|gradlew?\b.*[tT]est)(\s|$|:)"#)
nonisolated(unsafe) private let testWords = try! Regex(#"^(Run|Running|Rerun|Re-run)\b.*\btests?\b"#)
/// Commands that may have a test's name in what they are given, and don't run it.
private let lookers: Set<String> = ["git", "grep", "rg", "echo", "cat", "ls", "sed", "find", "gh"]

/// Whether a shell step is a test run, from its command or the line that describes it.
func runsTests(_ line: String) -> Bool {
    if let head = line.split(whereSeparator: \.isWhitespace).first, lookers.contains(String(head)) { return false }
    return line.firstMatch(of: testRun) != nil || line.firstMatch(of: testWords) != nil
}

/// When the pill's words change, so it never flickers: words come once they have held for a moment, stay long enough to be read, and
/// go a while after the work does. Steps that come too fast to name one by one are called "Working". The times are in ms.
public struct PillPace: Equatable, Sendable {
    /// How long words must hold before they are shown.
    public static let settle = 600
    /// The least time words stay up.
    public static let dwell = 2000
    /// How long the last words stay once nothing goes on.
    public static let linger = 1200
    /// How long words may stand after what they name is over, while quick steps come and go.
    public static let stale = 4000

    private var wanted: String?
    private var wantedAt = 0
    private var current: String?
    private var currentAt = 0
    /// Since when something other than `current` has been going on.
    private var behindAt: Int?

    public init() {}

    /// What goes on now (nil: nothing).
    public mutating func want(_ words: String?, now: Int) {
        if words != wanted {
            wanted = words
            wantedAt = now
        }
        if words == nil || words == current { behindAt = nil } else if behindAt == nil { behindAt = now }
    }

    /// What the pill shows at `now`.
    public mutating func shown(now: Int) -> String? {
        guard let due, now >= due.at else { return current }
        current = due.words
        currentAt = now
        behindAt = nil
        return current
    }

    /// In how long to ask again, when a change is on its way.
    public func next(now: Int) -> Int? { due.map { max(1, $0.at - now) } }

    private var due: (words: String?, at: Int)? {
        guard wanted != current else { return nil }
        guard let wanted else { return (nil, max(wantedAt + Self.linger, currentAt + Self.dwell)) }
        guard current != nil else { return (wanted, wantedAt + Self.settle) }
        let settled = max(wantedAt + Self.settle, currentAt + Self.dwell)
        // Nothing holds long enough to be named: say only that it works, rather than keep a name that is over.
        if current != justWorking, let behindAt, behindAt + Self.stale < settled { return (justWorking, behindAt + Self.stale) }
        return (wanted, settled)
    }
}
