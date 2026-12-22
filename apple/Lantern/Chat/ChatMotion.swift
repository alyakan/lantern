import LanternTweaks
import LanternView
import SwiftUI

// The chat's motion: how a row comes in, how a message you send travels from the box into the chat, and how the chat follows the
// newest row without ever pulling a reader away from what they are reading. What is decided (which rows are arriving, when to
// follow) is tested in LanternView/Arrivals.swift; this file is the drawing of it.
//
// Every number that sets the feel is a LanternTweaks knob, so it can be tuned live on a Debug build and then written down here.

// MARK: Knobs

/// The numbers that set how the chat moves. Read once where they are needed (a view reads them in its body, so a turned knob redraws
/// it); in a Release build every one of them is its default.
struct Knobs {
    /// Slows every animation down by this much, to watch them (1 is real time). Debug builds only turn it: `-motionSlow 6`.
    var slow: Double
    /// A row arriving (a reply, a card, a step line), and the rows around it making room.
    var arrive: Double
    var arriveBounce: Double
    /// The message you send, flying from the box.
    var send: Double
    var sendBounce: Double
    /// How far below its place a sent message starts when it rises (not flies).
    var rise: Double
    var sendStyle: SendStyle
    var replyStyle: ReplyStyle
    /// The chat following what arrived to its foot.
    var follow: Double
    /// How far the box presses in when you send (1 is not at all).
    var squish: Double

    enum SendStyle: Int { case rise, grow, fly }
    enum ReplyStyle: Int { case settle, unfold, slide }

    init() {
        slow = Tweaks.number("Slow motion", default: Self.launchSlow, in: 1 ... 10)
        arrive = Tweaks.number("Arrive duration", default: 0.42, in: 0.15 ... 1.2)
        arriveBounce = Tweaks.number("Arrive bounce", default: 0, in: 0 ... 0.4)
        send = Tweaks.number("Send duration", default: 0.5, in: 0.2 ... 1.2)
        sendBounce = Tweaks.number("Send bounce", default: 0.1, in: 0 ... 0.4)
        rise = Tweaks.number("Rise distance", default: 64, in: 0 ... 160)
        sendStyle = SendStyle(rawValue: Int(Tweaks.number("Send style: 0 rise, 1 grow, 2 fly", default: Self.launchValue("-motionSend", 2), in: 0 ... 2).rounded())) ?? .fly
        replyStyle = ReplyStyle(rawValue: Int(Tweaks.number("Reply style: 0 settle, 1 unfold, 2 slide", default: Self.launchValue("-motionReply", 0), in: 0 ... 2).rounded())) ?? .settle
        follow = Tweaks.number("Follow duration", default: 0.45, in: 0.15 ... 1)
        squish = Tweaks.number("Box press", default: 0.985, in: 0.94 ... 1)
    }

    private static var launchSlow: Double { launchValue("-motionSlow", 1) }

    /// A Debug launch can start a knob somewhere else (`-motionSlow 6`, `-motionSend 1`) to photograph a variant; shipping builds never read it.
    private static func launchValue(_ name: String, _ fallback: Double) -> Double {
        #if DEBUG
            let args = ProcessInfo.processInfo.arguments
            if let i = args.firstIndex(of: name), i + 1 < args.count, let x = Double(args[i + 1]) { return x }
        #endif
        return fallback
    }

    /// Reduce Motion, or a Debug launch with `-motionReduce` to look at that path without the setting.
    static func reduced(_ setting: Bool) -> Bool {
        #if DEBUG
            if ProcessInfo.processInfo.arguments.contains("-motionReduce") { return true }
        #endif
        return setting
    }

    /// Rows coming in and the rows around them moving: one spring, so a new row and its neighbours move as one.
    func arrival(reduce: Bool) -> Animation {
        reduce ? .easeInOut(duration: 0.2) : .spring(duration: arrive * slow, bounce: arriveBounce)
    }

    /// The box clearing and settling after a send.
    func settle(reduce: Bool) -> Animation {
        reduce ? .easeInOut(duration: 0.15) : .spring(duration: 0.38 * slow, bounce: 0)
    }

    /// The chat scrolling to its foot.
    func scrolling(reduce: Bool) -> Animation? {
        reduce ? nil : .spring(duration: follow * slow, bounce: 0)
    }

    var flight: Animation { .spring(duration: send * slow, bounce: sendBounce) }

    /// Declares every knob at once, so Lantern lists them all as soon as the chat is open, not as each is first used.
    static func declare() { _ = Knobs() }
}

// MARK: How a row comes in

/// Offset, scale and opacity in one: the shape of an arrival, for a transition to take from and to.
struct Lift: ViewModifier {
    var x: CGFloat = 0
    var y: CGFloat = 0
    var scale: CGFloat = 1
    var scaleY: CGFloat?
    var anchor: UnitPoint = .center
    var opacity = 1.0

    func body(content: Content) -> some View {
        content
            .scaleEffect(x: scale, y: scaleY ?? scale, anchor: anchor)
            .offset(x: x, y: y)
            .opacity(opacity)
    }
}

extension AnyTransition {
    /// Comes in from `lift` (and leaves by fading): a row arriving is moved a little, never more than the eye can follow.
    static func arriving(_ lift: Lift, leaving: AnyTransition = .opacity) -> AnyTransition {
        var from = lift
        from.opacity = 0
        return .asymmetric(insertion: .modifier(active: from, identity: Lift()), removal: leaving)
    }
}

extension Knobs {
    /// How a row comes and goes. `flying`: your own message that the send's flight carries in (it is hidden until it lands).
    func transition(for row: TimelineRow, flying: Bool, reduce: Bool) -> AnyTransition {
        if reduce { return .opacity }
        switch row.arrival {
        case .own:
            if flying { return .asymmetric(insertion: .identity, removal: .opacity) }
            switch sendStyle {
            case .grow: return .arriving(Lift(scale: 0.5, anchor: .bottomTrailing))
            case .rise, .fly: return .arriving(Lift(y: rise, scale: 0.92, anchor: .bottomTrailing))
            }
        case .reply:
            switch replyStyle {
            case .settle: return .arriving(Lift(y: 14))
            case .unfold: return .arriving(Lift(scale: 1, scaleY: 0.88, anchor: .top))
            case .slide: return .arriving(Lift(x: -18))
            }
        case .steps:
            return .arriving(Lift(y: 6))
        case .card:
            return .arriving(Lift(y: 16, scale: 0.94, anchor: .top), leaving: .opacity.combined(with: .scale(scale: 0.97, anchor: .top)))
        case .quiet:
            return .opacity
        }
    }
}

// MARK: A message flying from the box

/// A message you just sent, travelling from the box to its place in the chat. It is a copy drawn over the chat while the row itself,
/// already in place, waits unseen; where the copy lands the row appears and the copy goes, in one frame.
@Observable
@MainActor
final class SendFlights {
    struct Flight: Equatable {
        /// The row it flies to (`TimelineRow.id`).
        var row: String
        var text: String
        /// Where it starts: the box's field, when it was sent.
        var start: CGRect
        /// Where it lands, as the row says once it is laid out; nil until then.
        var target: CGRect?
        /// How dimmed the row is where it lands (a message still being taken is a little faint).
        var dim = 1.0
        var progress = 0.0
    }

    private(set) var flight: Flight?
    /// Changes each time something is sent: the box presses in and settles.
    private(set) var pulse = 0
    /// The box's field, kept up to date by the Composer. Only read at the moment of a send, so nothing redraws for it.
    @ObservationIgnored var field: CGRect = .zero
    @ObservationIgnored private var timeout: Task<Void, Never>?
    @ObservationIgnored private var knobs = Knobs()

    /// A send: the box presses in. And, when the message is plain and short enough to fly, it starts to; false if it won't (it
    /// then comes in as its row does).
    func begin(row: String, text: String, flies: Bool, reduce: Bool) -> Bool {
        pulse += 1
        knobs = Knobs()
        guard flies, !reduce, knobs.sendStyle == .fly, flight == nil, field.width > 0 else { return false }
        flight = Flight(row: row, text: text, start: field)
        // If the row never says where it is (it was folded away, or the screen changed), the copy doesn't hang over the chat.
        timeout?.cancel()
        timeout = Task { [weak self] in
            try? await Task.sleep(for: .seconds(1.2 + (self?.knobs.send ?? 0.5) * (self?.knobs.slow ?? 1) * 2))
            if !Task.isCancelled { self?.finish() }
        }
        return true
    }

    func flies(_ row: String) -> Bool { flight?.row == row }

    /// The row is laid out: it says where it is. The first time, the flight starts; after that (the chat scrolls, rows shift) it is
    /// only told the place it is flying to has moved.
    func land(row: String, at rect: CGRect, dim: Double) {
        guard flight?.row == row else { return }
        let first = flight?.target == nil
        flight?.target = rect
        flight?.dim = dim
        guard first else { return }
        withAnimation(knobs.flight) {
            flight?.progress = 1
        } completion: { [weak self] in
            self?.finish()
        }
    }

    func finish() {
        timeout?.cancel()
        flight = nil
    }
}

private struct SendFlightsKey: EnvironmentKey {
    static let defaultValue: SendFlights? = nil
}

extension EnvironmentValues {
    var sendFlights: SendFlights? {
        get { self[SendFlightsKey.self] }
        set { self[SendFlightsKey.self] = newValue }
    }
}

/// The copy of a sent message, in flight.
private struct FlightGhost: View, Animatable {
    var progress: Double
    let flight: SendFlights.Flight
    /// The overlay's place on the screen, and its size.
    let origin: CGPoint
    let size: CGSize
    @Environment(\.theme) private var theme

    var animatableData: Double {
        get { progress }
        set { progress = newValue }
    }

    var body: some View {
        // Its bottom-left corner goes from the foot of the field to the foot of its row. A little arc: it leaves sideways first.
        let from = CGPoint(x: flight.start.minX + 2 - origin.x, y: flight.start.maxY - 2 - origin.y)
        let to = flight.target.map { CGPoint(x: $0.minX - origin.x, y: $0.maxY - origin.y) } ?? from
        let across = 1 - (1 - min(progress, 1)) * (1 - min(progress, 1))
        let x = from.x + (to.x - from.x) * (progress < 1 ? across : progress)
        let y = from.y + (to.y - from.y) * progress
        ZStack(alignment: .bottomLeading) {
            PlainBubble(text: flight.text, fill: min(1, progress * 3))
                .frame(width: flight.target?.width, height: flight.target?.height)
                .opacity(1 - (1 - flight.dim) * min(1, progress))
                .offset(x: x, y: y - size.height)
        }
        .frame(width: size.width, height: size.height, alignment: .bottomLeading)
    }
}

/// Over the whole chat, where the flying copy is drawn.
private struct FlightLayer: View {
    let flights: SendFlights

    var body: some View {
        GeometryReader { geo in
            if let flight = flights.flight {
                FlightGhost(progress: flight.progress, flight: flight, origin: geo.frame(in: .global).origin, size: geo.size)
            }
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

extension View {
    /// The chat's motion for everything under it: the send's flight is drawn over it, and the knobs are declared.
    func chatMotion(_ flights: SendFlights) -> some View {
        environment(\.sendFlights, flights)
            .overlay { FlightLayer(flights: flights) }
            .onAppear { Knobs.declare() }
    }

    /// Reports where this message bubble is so the flight knows where to land (only while it is the one flying).
    func flightTarget(_ flights: SendFlights?, row: String, flying: Bool, dim: Double) -> some View {
        onGeometryChange(for: CGRect.self) { proxy in
            flying ? proxy.frame(in: .global) : .zero
        } action: { rect in
            if flying, rect.width > 0 { flights?.land(row: row, at: rect, dim: dim) }
        }
    }
}

// MARK: Following the foot

/// Whether the reader is at the foot of the chat, and how much arrived while they were not.
@Observable
@MainActor
final class FootTracker {
    /// At the foot (within Foot.slack), or following it.
    private(set) var pinned = true
    /// Rows that came while the reader was reading further up.
    private(set) var unseen = 0
    /// The height of what sits over the message box, so the jump button rests above it.
    private(set) var inset: CGFloat = 0
    @ObservationIgnored var phase: ScrollPhase = .idle

    /// The scroll view says whether it is within reach of the foot. Content growing under a reader at rest says nothing about where
    /// they are; only a finger (or the chat's own scroll arriving at the foot) does.
    func moved(atFoot: Bool) {
        switch phase {
        case .tracking, .interacting, .decelerating: pinned = atFoot
        case .idle, .animating: if atFoot { pinned = true }
        @unknown default: break
        }
        if pinned { unseen = 0 }
    }

    #if DEBUG
    /// The motion demo stands in for a finger that scrolled the reader away from the foot.
    func readerLeft() { pinned = false }
    #endif

    func measured(_ height: CGFloat) {
        if abs(height - inset) > 0.5 { inset = height }
    }

    func arrived(_ plan: ArrivalPlan) -> Bool {
        guard plan.animate else { return false }
        if Foot.follows(pinned: pinned, own: plan.own) {
            unseen = 0
            pinned = true
            return true
        }
        unseen += plan.added.count
        return false
    }
}

private struct FootFollowing: ViewModifier {
    @Binding var position: ScrollPosition
    let tracker: FootTracker
    let plan: ArrivalPlan
    let knobs: Knobs
    @Environment(\.accessibilityReduceMotion) private var reduceSetting

    func body(content: Content) -> some View {
        content
            .onScrollPhaseChange { _, new in tracker.phase = new }
            .onScrollGeometryChange(for: Bool.self) { geo in
                let toFoot = geo.contentSize.height + geo.contentInsets.bottom - geo.visibleRect.maxY
                return Foot.pinned(distance: toFoot)
            } action: { _, atFoot in
                tracker.moved(atFoot: atFoot)
            }
            .onChange(of: plan.token) {
                if tracker.arrived(plan) {
                    withAnimation(knobs.scrolling(reduce: Knobs.reduced(reduceSetting))) { position.scrollTo(edge: .bottom) }
                }
            }
    }
}

extension View {
    /// The chat follows what arrives to its foot while the reader is there (or when the arrival is their own message), and leaves
    /// them where they are otherwise.
    func followsFoot(_ position: Binding<ScrollPosition>, tracker: FootTracker, plan: ArrivalPlan, knobs: Knobs) -> some View {
        modifier(FootFollowing(position: position, tracker: tracker, plan: plan, knobs: knobs))
    }

    /// Tells the tracker how tall this is (what sits over the message box).
    func measuring(_ tracker: FootTracker) -> some View {
        onGeometryChange(for: CGFloat.self) { $0.size.height } action: { tracker.measured($0) }
    }

    /// A small button over the chat's foot that takes a reader who scrolled up back down to the newest message. Goes after the
    /// safe-area inset it rests above.
    func jumpToLatest(_ tracker: FootTracker, knobs: Knobs, go: @escaping () -> Void) -> some View {
        modifier(JumpToLatest(tracker: tracker, knobs: knobs, go: go))
    }
}

private struct JumpToLatest: ViewModifier {
    let tracker: FootTracker
    let knobs: Knobs
    let go: () -> Void
    @Environment(\.theme) private var theme
    @Environment(\.accessibilityReduceMotion) private var reduceSetting

    func body(content: Content) -> some View {
        let reduce = Knobs.reduced(reduceSetting)
        content.overlay(alignment: .bottom) {
            if !tracker.pinned {
                Button(action: go) {
                    HStack(spacing: 6) {
                        Image(systemName: "chevron.down").font(.system(size: 13, weight: .bold))
                        if tracker.unseen > 0 {
                            Text(tracker.unseen == 1 ? "New message" : "\(tracker.unseen) new").font(.lantern(.footnote).weight(.semibold))
                        }
                    }
                    .foregroundStyle(theme.ink)
                    .padding(.horizontal, tracker.unseen > 0 ? 14 : 0)
                    .frame(minWidth: 38, minHeight: 38)
                    .glassEffect(.regular.interactive(), in: Capsule())
                    .contentShape(Capsule())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(tracker.unseen > 0 ? "Jump to the latest, \(tracker.unseen) new" : "Jump to the latest")
                // Rests just above whatever sits over the box (the box, its cards, the checklist).
                .padding(.bottom, tracker.inset + 10)
                .transition(reduce ? .opacity : .scale(scale: 0.7).combined(with: .opacity))
            }
        }
        .animation(knobs.arrival(reduce: reduce), value: tracker.pinned)
        .animation(knobs.arrival(reduce: reduce), value: tracker.unseen > 0)
    }
}
