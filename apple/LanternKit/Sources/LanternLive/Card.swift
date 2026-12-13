import Foundation

/// What the card on the lock screen says. The Mac sends exactly this (a JSON string, `props`) with each push, so the two must
/// agree: see ACTIVITY_NAME, Detail, props_json and Summary::props in src-tauri/src/remote/live_activity.rs. The project's name,
/// a state and when the turn began, then what the Mac adds when it has it: the chat's own title, how many steps of its plan are
/// done, what a chat that needs you asks for (one word), and how much of the plan's five-hour window is used. A summary card
/// (a Mac that lists "livesummary") carries up to three chats and how many are in each state. Never a command, a file, a
/// question or any of Claude's words.
public enum CardStatus: String, Codable, Sendable {
    case working
    case needsYou = "needs_you"
    case done
    case failed

    public init(from decoder: any Decoder) throws {
        self = CardStatus(rawValue: try decoder.singleValueContainer().decode(String.self)) ?? .working
    }
}

public struct CardChat: Codable, Equatable, Sendable {
    public var project: String
    public var status: CardStatus
    public var title: String?
    public var since: Int?

    public init(project: String, status: CardStatus, title: String? = nil, since: Int? = nil) {
        self.project = project
        self.status = status
        self.title = title
        self.since = since
    }
}

public struct CardCounts: Codable, Equatable, Sendable {
    public var needsYou: Int
    public var working: Int
    public var done: Int
    public var failed: Int

    public init(needsYou: Int, working: Int, done: Int, failed: Int) {
        self.needsYou = needsYou
        self.working = working
        self.done = done
        self.failed = failed
    }

    enum CodingKeys: String, CodingKey {
        case needsYou = "needs_you", working, done, failed
    }
}

public struct CardProps: Codable, Equatable, Sendable {
    public var project: String
    public var status: CardStatus
    /// When the turn began, ms since the epoch.
    public var since: Int
    public var title: String?
    public var stepsDone: Int?
    public var stepsTotal: Int?
    /// "command", "edit", "question", "approval" or "tool".
    public var needs: String?
    /// How much of the plan's five-hour window is used, 0 to 100.
    public var plan: Int?
    public var chats: [CardChat]?
    public var counts: CardCounts?

    public init(project: String, status: CardStatus, since: Int, title: String? = nil, stepsDone: Int? = nil, stepsTotal: Int? = nil,
                needs: String? = nil, plan: Int? = nil, chats: [CardChat]? = nil, counts: CardCounts? = nil) {
        self.project = project
        self.status = status
        self.since = since
        self.title = title
        self.stepsDone = stepsDone
        self.stepsTotal = stepsTotal
        self.needs = needs
        self.plan = plan
        self.chats = chats
        self.counts = counts
    }

    enum CodingKeys: String, CodingKey {
        case project, status, since, title, needs, plan, chats, counts
        case stepsDone = "steps_done"
        case stepsTotal = "steps_total"
    }

    /// The same as a JSON string, as a push carries it (what the app starts its own card with).
    public var json: String {
        (try? String(decoding: JSONEncoder().encode(self), as: UTF8.self)) ?? "{}"
    }
}

/// The props a push carries; nil when they don't read.
public func cardProps(_ json: String) -> CardProps? {
    try? JSONDecoder().decode(CardProps.self, from: Data(json.utf8))
}

/// The colours the card uses: one per state, grey once it is stale. (With the screen dimmed the card draws them white.)
public enum CardHue: Sendable, Equatable {
    case working, needsYou, done, failed, stale
}

public struct StepsLook: Equatable, Sendable {
    public var done: Int
    public var total: Int
    public var words: String

    public init(done: Int, total: Int, words: String) {
        self.done = done
        self.total = total
        self.words = words
    }
}

public struct PlanLook: Equatable, Sendable {
    public var percent: Int
    /// Grey until 80%, then amber, and red at the limit, as on Home.
    public var hue: CardHue

    public init(percent: Int, hue: CardHue) {
        self.percent = percent
        self.hue = hue
    }
}

/// One chat's card, in words.
public struct ChatLook: Equatable, Sendable {
    public var words: String
    public var symbol: String
    public var hue: CardHue
    /// A working chat shows a timer from `since`.
    public var timer: Bool
    public var steps: StepsLook?
    public var asks: String
    public var plan: PlanLook?
    /// The compact island's trailing words.
    public var compact: String
}

private func hue(_ s: CardStatus) -> CardHue {
    switch s {
    case .working: .working
    case .needsYou: .needsYou
    case .done: .done
    case .failed: .failed
    }
}

public func cardSymbol(_ s: CardStatus) -> String {
    switch s {
    case .working: "ellipsis.bubble.fill"
    case .needsYou: "exclamationmark.bubble.fill"
    case .done: "checkmark.circle.fill"
    case .failed: "xmark.octagon.fill"
    }
}

public func cardWord(_ s: CardStatus) -> String {
    switch s {
    case .working: "Working"
    case .needsYou: "Needs you"
    case .done: "Done"
    case .failed: "Stopped"
    }
}

private func live(_ s: CardStatus) -> Bool { s == .working || s == .needsYou }

/// A chat's card. Stale (the Mac hasn't pushed for a while, say it went to sleep), a card that was working says so instead of
/// going on saying Working.
public func chatLook(_ p: CardProps, stale isStale: Bool) -> ChatLook {
    let stale = isStale && live(p.status)
    let total = max(p.stepsTotal ?? 0, 0)
    let done = total > 0 ? min(max(p.stepsDone ?? 0, 0), total) : 0
    let steps = total > 0 ? StepsLook(done: done, total: total, words: done == total ? "All \(total) steps done" : "\(done) of \(total) steps") : nil
    let plan = p.plan.map { raw -> PlanLook in
        let v = min(max(raw, 0), 100)
        return PlanLook(percent: v, hue: v >= 100 ? .failed : v >= 80 ? .needsYou : .stale)
    }
    let asking: [String: String] = ["command": "Wants to run a command", "edit": "Wants to change a file", "question": "Has a question",
                                    "approval": "Needs your approval", "tool": "Wants to use a tool"]
    let asks = p.status == .needsYou && !stale ? asking[p.needs ?? ""] ?? "" : ""
    let words = stale ? "Not updating" : cardWord(p.status)
    let working = p.status == .working && !stale
    return ChatLook(words: words, symbol: stale ? "zzz" : cardSymbol(p.status), hue: stale ? .stale : hue(p.status), timer: working,
                    steps: steps, asks: asks, plan: plan, compact: steps != nil && working ? "\(done)/\(total)" : words)
}

/// The summary card: a headline of counts, then up to three chats.
public struct SummaryLook: Equatable, Sendable {
    public var headline: String
    public var symbol: String
    public var hue: CardHue
    public var rows: [CardChat]
    /// How many chats the rows don't show.
    public var more: Int
    public var compact: String
    public var stale: Bool
}

public func summaryLook(_ p: CardProps, stale isStale: Bool) -> SummaryLook {
    let stale = isStale && live(p.status)
    let c = p.counts ?? CardCounts(needsYou: 0, working: 0, done: 0, failed: 0)
    let (needs, working, done, failed) = (max(c.needsYou, 0), max(c.working, 0), max(c.done, 0), max(c.failed, 0))
    let quiet = needs + working == 0
    let parts = [needs > 0 ? "\(needs) need\(needs == 1 ? "s" : "") you" : "", working > 0 ? "\(working) working" : "",
                 quiet && done > 0 ? "\(done) done" : "", quiet && failed > 0 ? "\(failed) stopped" : ""].filter { !$0.isEmpty }
    let rows = Array((p.chats ?? []).prefix(3))
    return SummaryLook(
        headline: stale ? "Not updating" : parts.isEmpty ? "Nothing running" : parts.joined(separator: " · "),
        symbol: stale ? "zzz" : cardSymbol(p.status), hue: stale ? .stale : hue(p.status),
        rows: rows, more: max(needs + working + done + failed - rows.count, 0),
        compact: stale ? "…" : needs > 0 ? "\(needs)!" : working > 0 ? "\(working)" : "✓", stale: stale
    )
}

/// A row's hue on the summary card.
public func rowHue(_ s: CardStatus, stale: Bool) -> CardHue { stale ? .stale : hue(s) }
