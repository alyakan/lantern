import LanternSync

// What the chat's motion decides from its rows, kept out of the views so it can be tested: how a row comes in, whether a change
// of rows is worth animating at all, and whether the chat should follow its newest row to the foot.

/// How a row comes in, by what it is: your own words rise out of the box, Claude's reply settles in, the steps line is quiet, a card
/// (something that asks, or reports) arrives with a little more weight, the rest just fades.
public enum Arrival: Sendable, Equatable {
    case own, reply, steps, card, quiet
}

public extension TimelineRow {
    var arrival: Arrival {
        switch kind {
        case .user: .own
        case .assistant, .summary: .reply
        case .steps, .shell: .steps
        case .page, .deck, .prompt, .desktop, .report, .started: .card
        case .turn, .compact, .day, .hook, .note: .quiet
        }
    }

    /// What of the row changes how it is laid out without changing who it is: a reply that turned into a summary, a prompt that was
    /// answered, a run of steps that finished, your message that was taken. A change of it is animated too.
    var shape: Int {
        switch self {
        case let .user(u, _): (u.sending ? 1 : 0) | (u.held ? 2 : 0) | (u.failed != nil ? 4 : 0)
        case .assistant: 0
        case .summary: 1
        case let .prompt(p): ["open": 0, "allowed": 1, "denied": 2, "withdrawn": 3][p.state.rawValue] ?? 0
        case let .steps(s): s.chips.contains { $0.running } ? 1 : 0
        case let .hook(h): h.going ? 1 : 0
        default: 0
        }
    }
}

/// What a change of the chat's rows asks of the screen: animate it or not, and which rows arrived.
public struct ArrivalPlan: Equatable, Sendable {
    /// A row or two came or went (or one changed shape) in a chat already on screen: that is animated. A page of history, or the whole
    /// chat landing, just is (animating those flashed).
    public var animate = false
    /// Changes by one each time the rows change. What an `.animation(value:)` watches.
    public var token = 0
    /// The ids that are new since the last plan.
    public var added: [String] = []
    /// Your own message, sent from this phone, is among them.
    public var own = false

    public init() {}
}

/// Compares the rows drawn now with the ones drawn before, cheaply: a hash of the rows' ids and shapes tells at once that nothing
/// changed (a streaming reply's text changes on every token and must cost nothing here).
public struct Arrivals: Sendable {
    /// The most rows that coming or going still counts as "arriving".
    public static let few = 4

    private var ids: [String] = []
    private var signature = 0
    private var plan = ArrivalPlan()

    public init() {}

    public var count: Int { ids.count }

    /// The plan for `rows`: the same one again while they are the same rows in the same shapes.
    public mutating func plan(_ rows: [TimelineRow]) -> ArrivalPlan {
        var hasher = Hasher()
        for row in rows {
            hasher.combine(row.id)
            hasher.combine(row.shape)
        }
        let now = hasher.finalize()
        guard now != signature || rows.count != ids.count else { return plan }
        let next = rows.map(\.id)
        let before = Set(ids)
        let after = Set(next)
        let added = next.filter { !before.contains($0) }
        let gone = ids.filter { !after.contains($0) }
        var out = ArrivalPlan()
        out.token = plan.token + 1
        out.added = added
        out.animate = !ids.isEmpty && added.count <= Self.few && gone.count <= Self.few
        out.own = added.contains { $0.hasPrefix("u-local-") }
        ids = next
        signature = now
        plan = out
        return out
    }
}

/// Whether the chat follows what arrives to its foot.
public enum Foot {
    /// How far from the foot (points) still counts as being at it: a finger resting a little above it, the rubber band.
    public static let slack = 80.0

    public static func pinned(distance: Double) -> Bool { distance <= slack }

    /// The chat goes to the foot of what arrived when it was already there, or when the arrival is the reader's own message (they
    /// just wrote it, so they want to see it go). Never otherwise: someone reading further up is not pulled away.
    public static func follows(pinned: Bool, own: Bool) -> Bool { pinned || own }
}
