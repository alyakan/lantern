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
        case .assistant, .summary, .update: .reply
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
        case .update: 2
        case let .prompt(p): ["open": 0, "allowed": 1, "denied": 2, "withdrawn": 3][p.state.rawValue] ?? 0
        case let .steps(s): s.chips.contains { $0.running } ? 1 : 0
        case let .hook(h): h.going ? 1 : 0
        // A page's buttons leave with it being answered: its card changes height.
        case let .page(p): p.live ? 1 : 0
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
    /// How many of the new rows a reader would call a message (their own, Claude's replies): what "N new" counts. Steps, cards, turns,
    /// days and notes arrive too, but they are not something to jump down for.
    public var news = 0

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
        // News is what came after the newest row the reader already had (older rows paged in above are not), and only messages: their
        // own and Claude's replies. Counted also for a catch-up too big to animate.
        if !before.isEmpty, let known = rows.lastIndex(where: { before.contains($0.id) }) {
            out.news = rows[(known + 1)...].filter { $0.arrival == .own || $0.arrival == .reply }.count
        }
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


/// Whether the reader is at the foot of the chat, and how much arrived while they were not: the decision behind the "jump to latest"
/// button and the chat's following, free of the views so it can be tested.
///
/// The reader leaves the foot by moving: the bottom of what is visible goes up, and further than the slack. Content growing under
/// them (a reply streaming in, a code block landing), or the chat getting shorter, moves nothing of theirs, so it never counts. That
/// is what tells a finger resting at the foot from one that dragged away, and a scroll the chat did not start (the status-bar tap to
/// the top) from the chat's own scroll to the foot (the visible bottom only ever goes down in that).
public struct FootState: Sendable, Equatable {
    /// Where the scroll view is: the bottom of what is visible, and the end of the chat (its content and what sits under the box),
    /// both in the content's own coordinates.
    public struct Sample: Sendable, Equatable {
        public var maxY: Double
        public var end: Double
        public init(maxY: Double, end: Double) {
            self.maxY = maxY
            self.end = end
        }
    }

    /// What a new row asks of the screen.
    public enum Follow: Sendable, Equatable {
        /// Nothing: it stays where it is, or stays pinned on its own as the chat grows.
        case none
        /// Scroll to the foot, in the arrival's own motion.
        case glide
    }

    /// At the foot (within Foot.slack), or following it.
    public private(set) var pinned = true
    /// Messages that came while the reader was reading further up.
    public private(set) var unseen = 0
    private var last: Sample?
    /// Where the visible bottom was when the reader was last at the foot, kept up with the chat as it follows (and lowered as the chat
    /// gets shorter): how far they have gone from it is how far they moved, whatever the content did.
    private var anchor: Double?

    /// How far from where they were at the foot the visible bottom must go up to count as the reader moving: more than the layout
    /// settling by a point or two as a tall row lands, less than a few frames of a finger.
    public static let leaveBy = 12.0

    public init() {}

    /// `byChat`: the chat is scrolling itself to the foot (its glide), whose first frame starts from where the chat was: those moves are
    /// the chat's, and the reader has not left by them.
    ///
    /// The reader leaves by moving up more than `leaveBy`, also inside the slack (a flick up to re-read a line is leaving, and the next
    /// streamed line must not snap them back). The slack only decides coming back: at the foot itself, or moving down within it.
    ///
    /// `byReader`: the reader's own finger moved it (dragging, or a fling); coming back down inside the slack counts only then, and
    /// only by a real move (`comeBackBy`), not the layout settling by a fraction of a point.
    public mutating func scrolled(to sample: Sample, byChat: Bool = false, byReader: Bool = true) {
        defer {
            last = sample
            if pinned { unseen = 0 }
        }
        let distance = sample.end - sample.maxY
        if !pinned {
            let movingDown = byReader && (last.map { sample.maxY - $0.maxY >= Self.comeBackBy } ?? false)
            if distance <= Self.atTheFoot || (Foot.pinned(distance: distance) && movingDown) {
                pinned = true
                anchor = sample.maxY
            }
            return
        }
        guard var held = anchor else {
            anchor = sample.maxY
            return
        }
        // The visible bottom going up by as much as the chat got shorter is the chat moving, not the reader.
        if let last { held -= max(0, last.end - sample.end) }
        // The chat catching up with what grew (its own scroll to the foot) only ever raises it; and it is never past the end, so a
        // rubber band that pulled beyond it and springs back is not a move up.
        held = min(max(held, sample.maxY), sample.end)
        anchor = held
        if !byChat, held - sample.maxY > Self.leaveBy { pinned = false }
    }

    /// How far down (points) the reader's own scroll must move within the slack to count as coming back.
    public static let comeBackBy = 2.0

    /// How close to the end (points) counts as being at it, whatever the reader was doing: the foot itself, and the rubber band past it.
    public static let atTheFoot = 1.0

    /// The motion demo (Debug builds) stands in for a finger that scrolled the reader away from the foot.
    public mutating func readerLeft() { pinned = false }

    /// The reader tapped "jump to the latest": they are at the foot from now on (the chat is about to carry them there, and keeps
    /// following what grows), whatever the first frames of that scroll look like. Nothing is unseen any more, and no old anchor is
    /// left for the scroll that is about to come.
    public mutating func jumped() {
        pinned = true
        unseen = 0
        anchor = nil
    }

    /// Rows arrived. A new row (or the reader's own message) carries the chat to the foot; a change of shape only keeps a pinned
    /// reader pinned, and the chat's growth does that.
    public mutating func arrived(_ plan: ArrivalPlan) -> Follow {
        // A catch-up too big to animate is not carried by a glide, but a reader away still has the messages counted.
        guard plan.animate else {
            if !pinned { unseen += plan.news }
            return .none
        }
        if Foot.follows(pinned: pinned, own: plan.own) {
            unseen = 0
            pinned = true
            guard !plan.added.isEmpty else { return .none }
            // Where they were at the foot long ago is no anchor for the scroll that is about to come (with Reduce Motion nothing marks
            // it as the chat's): the next sample starts one.
            anchor = nil
            return .glide
        }
        unseen += plan.news
        return .none
    }
}

public extension Foot {
    /// The chat keeps the foot in view as it grows under a reader who is at it, also while a finger rests there; not while a finger
    /// drags or a fling carries on (that would fight it).
    static func followsGrowth(pinned: Bool, fingerMoving: Bool) -> Bool { pinned && !fingerMoving }

    /// The scroll view's moves are the chat's own (its glide to the foot, which starts from where the chat was) only while no finger is
    /// on them: a finger that drags during the glide is the reader leaving, and is theirs to keep.
    static func chatScrolling(gliding: Bool, fingerMoving: Bool) -> Bool { gliding && !fingerMoving }
}

/// The glide back to the foot: how far from it the chat still is, so many seconds after setting off. The chat draws each frame
/// that far above the foot as it is then, so it lands on the real foot of a reply that grew on the way.
public struct FootGlide: Equatable, Sendable {
    /// Quick to start, soft to land, no bounce.
    public static let duration = 0.4
    /// Screens: from further up than this it starts this far from the foot. A glide over a long chat is a blur, read as a jump.
    public static let reach = 1.5
    /// How far from the foot it starts.
    private let gap: Double

    public init(distance: Double, screen: Double) {
        gap = max(0, min(distance, screen * Self.reach))
    }

    public func remaining(after seconds: Double) -> Double {
        let left = 1 - min(max(seconds / Self.duration, 0), 1)
        return gap * left * left * left
    }
}

/// The glide's clock, told each display frame. A frame that comes late counts as two at most: a stall slows the glide for a
/// moment rather than skipping it to its end. But on a screen that draws only a few frames a second the glide still lands
/// after `longest`, rather than crawling there.
public struct GlideClock: Sendable {
    public static let longest = FootGlide.duration * 2
    private var first: Double?
    private var last: Double?
    private var elapsed = 0.0

    public init() {}

    /// How far into the glide the frame shown at `next` is; `now` is when the one before it was shown.
    public mutating func tick(now: Double, next: Double) -> Double {
        elapsed += min(next - (last ?? now), 1.0 / 30)
        last = next
        let began = first ?? now
        first = began
        if next - began >= Self.longest { elapsed = max(elapsed, FootGlide.duration) }
        return elapsed
    }
}

/// Whether a finger on the chat takes a running glide over. A finger that comes down during it does, as touching a moving list
/// stops it, and so does one that drags. One already resting there when the glide set off (the reader waiting at the foot) does
/// not: the new row still comes into view. Taking the glide over is not leaving the foot: only dragging away is (FootState).
public struct GlideFinger: Sendable {
    private var resting: Bool

    public init(down: Bool) { resting = down }

    public mutating func takes(down: Bool, dragging: Bool) -> Bool {
        if dragging { return true }
        if !down { resting = false }
        return down && !resting
    }
}

/// Growth that came while a finger was moving (dragging, or a fling still running) cannot be followed then, or it would fight the
/// finger; it is followed once when the chat comes to rest, if the reader is still at the foot.
public struct GrowthFollow: Sendable, Equatable {
    private var deferred = false

    public init() {}

    /// The chat grew. True: follow it now. Otherwise it is left (and kept for when the chat rests, if it was a finger that stopped it).
    public mutating func grew(pinned: Bool, fingerMoving: Bool) -> Bool {
        guard pinned else { return false }
        if fingerMoving {
            deferred = true
            return false
        }
        return true
    }

    /// The chat came to rest. True: it grew meanwhile and the reader is still at the foot, so follow it once.
    public mutating func rested(pinned: Bool) -> Bool {
        defer { deferred = false }
        return deferred && pinned
    }
}

/// Watches the row a sent message is flying to, so the copy in the air goes the moment there is nothing to land on: the local message
/// was taken away again, or its send failed. A row that has not come yet is waited for (the flight's own timeout covers one that never does).
public struct FlightWatch: Sendable, Equatable {
    public let row: String
    private var seen = false

    public init(row: String) { self.row = row }

    /// True when the flight should end now, given the rows drawn.
    public mutating func ended(by rows: [TimelineRow]) -> Bool {
        guard let found = rows.first(where: { $0.id == row }) else { return seen }
        seen = true
        guard case let .user(item, _) = found else { return true }
        return item.failed != nil
    }
}
