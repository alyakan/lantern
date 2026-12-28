import LanternStore
import LanternView
import SwiftUI

// The chat's motion: how a row comes in, how a message you send travels from the box into the chat, and how the chat follows the
// newest row without ever pulling a reader away from what they are reading. What is decided (which rows are arriving, when to
// follow) is tested in LanternView/Arrivals.swift; this file is the drawing of it.
//
// The feel is Messages': things move a short way, on springs that settle without bouncing, and one thing at a time. Reduce Motion
// replaces every movement with a cross-fade.

// MARK: The numbers

enum Motion {
    /// Debug builds only: `-motionSlow 6` plays every animation at a sixth of its speed, to photograph its frames; `-motionReduce` takes
    /// the Reduce Motion path without the setting. A Release build has neither (both are 1 and false).
    static let slow: Double = {
        #if DEBUG
            let args = ProcessInfo.processInfo.arguments
            if let i = args.firstIndex(of: "-motionSlow"), i + 1 < args.count, let x = Double(args[i + 1]), x >= 1 { return x }
        #endif
        return 1
    }()

    /// Reduce Motion (the setting, or the Debug launch argument that stands in for it).
    static func reduced(_ setting: Bool) -> Bool {
        #if DEBUG
            if ProcessInfo.processInfo.arguments.contains("-motionReduce") { return true }
        #endif
        return setting
    }

    /// A row arriving, and the rows around it making room: one spring, so a new row and its neighbours move as one.
    static func arrival(reduce: Bool) -> Animation {
        reduce ? .easeInOut(duration: 0.2 * slow) : .spring(duration: 0.42 * slow, bounce: 0)
    }

    /// The box clearing, and shrinking back to one line, once a message has left it.
    static func clearing(reduce: Bool) -> Animation {
        reduce ? .easeInOut(duration: 0.15 * slow) : .spring(duration: 0.38 * slow, bounce: 0)
    }

    /// A message flying from the box into the chat: a touch of give where it lands, no more.
    static var flight: Animation { .spring(duration: 0.5 * slow, bounce: 0.08) }

    /// How far below its place a message rises when it can't fly (a long one, or one with photos).
    static let rise: CGFloat = 36
}

// MARK: Reduce Motion, for every screen

// What moves asks here, so no screen has to remember the setting: with Reduce Motion on, a change takes a short fade's time, and
// what would slide or grow in fades where it stands.

@MainActor extension Motion {
    static var isReduced: Bool { reduced(UIAccessibility.isReduceMotionEnabled) }
}

@MainActor extension Animation {
    /// `animation`, or a short fade under Reduce Motion.
    static func calm(_ animation: Animation) -> Animation {
        Motion.isReduced ? .easeInOut(duration: 0.2) : animation
    }
}

@MainActor extension AnyTransition {
    /// Slides in from `edge` as it fades, and out the same way; only fades under Reduce Motion.
    static func slides(from edge: Edge) -> AnyTransition {
        Motion.isReduced ? .opacity : .move(edge: edge).combined(with: .opacity)
    }

    /// Grows in from `scale` as it fades; only fades under Reduce Motion.
    static func grows(from scale: CGFloat, anchor: UnitPoint = .center) -> AnyTransition {
        Motion.isReduced ? .opacity : .scale(scale: scale, anchor: anchor).combined(with: .opacity)
    }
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

extension Motion {
    /// How a row comes and goes, by what it is. `flying`: your own message that the send's flight carries in (it is hidden until it lands).
    static func transition(for row: TimelineRow, flying: Bool, reduce: Bool) -> AnyTransition {
        if reduce { return .opacity }
        switch row.arrival {
        case .own:
            if flying { return .asymmetric(insertion: .identity, removal: .opacity) }
            return .arriving(Lift(y: rise, scale: 0.92, anchor: .bottomTrailing))
        case .reply:
            return .arriving(Lift(y: 12))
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

    /// The copy in the air, and where it is. Changes on every frame of the flight: only the layer that draws it reads it.
    private(set) var flight: Flight?
    /// The row being flown to, kept apart from the flight so the chat (which only needs to know which row waits unseen) isn't redrawn
    /// as the copy moves.
    private(set) var flyingRow: String?
    /// The box's field, kept up to date by the Composer. Only read at the moment of a send, so nothing redraws for it.
    @ObservationIgnored var field: CGRect = .zero
    @ObservationIgnored private var timeout: Task<Void, Never>?
    @ObservationIgnored private var watch: FlightWatch?
    /// Which flight is in the air: a completion or a timeout of an earlier one must not end a later one (a send that failed, then tried again).
    @ObservationIgnored private var serial = 0

    /// A send. When the message is plain and short enough to fly, it starts to; false if it won't (it then comes in as its row does).
    func begin(row: String, text: String, flies: Bool, reduce: Bool) -> Bool {
        guard flies, !reduce, flight == nil, field.width > 0 else { return false }
        serial += 1
        let mine = serial
        flyingRow = row
        watch = FlightWatch(row: row)
        flight = Flight(row: row, text: text, start: field)
        // If the row never says where it is (it was folded away, or the screen changed), the copy doesn't hang over the chat.
        timeout?.cancel()
        timeout = Task { [weak self] in
            try? await Task.sleep(for: .seconds(1.2 + 1.0 * Motion.slow))
            if !Task.isCancelled { self?.finish(ifFlight: mine) }
        }
        return true
    }

    func flies(_ row: String) -> Bool { flyingRow == row }

    /// Whether a copy is in the air (the box keeps its placeholder away until it has gone).
    var inAir: Bool { flyingRow != nil }

    /// The rows changed: if the one flown to was taken away again, or its send failed, the copy goes at once, not at the timeout.
    func rowsChanged(_ rows: [TimelineRow]) {
        guard flyingRow != nil, var watching = watch else { return }
        let over = watching.ended(by: rows)
        watch = watching
        if over { finish() }
    }

    /// The row is laid out: it says where it is. The first time, the flight starts; after that (the chat scrolls, rows shift) it is
    /// only told the place it is flying to has moved.
    func land(row: String, at rect: CGRect, dim: Double) {
        guard flight?.row == row else { return }
        let first = flight?.target == nil
        flight?.target = rect
        flight?.dim = dim
        guard first else { return }
        let mine = serial
        withAnimation(Motion.flight) {
            flight?.progress = 1
        } completion: { [weak self] in
            self?.finish(ifFlight: mine)
        }
    }

    /// Ends the flight only if it is still the one that asked (not a later one that started after it).
    private func finish(ifFlight id: Int) {
        if serial == id { finish() }
    }

    func finish() {
        timeout?.cancel()
        flight = nil
        flyingRow = nil
        watch = nil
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
        // Never below where it started: a reader scrolled up has the row far below the screen until the chat comes down to it, and the
        // copy shouldn't dive under the box and come back.
        let to = flight.target.map { CGPoint(x: $0.minX - origin.x, y: min($0.maxY - origin.y, from.y)) } ?? from
        let across = 1 - (1 - min(progress, 1)) * (1 - min(progress, 1))
        let x = from.x + (to.x - from.x) * (progress < 1 ? across : progress)
        let y = from.y + (to.y - from.y) * progress
        ZStack(alignment: .bottomLeading) {
            PlainBubble(text: flight.text, fill: min(1, progress * 3))
                .frame(width: flight.target?.width, height: flight.target?.height)
                // Until the row says where it is, the copy is the draft where it was typed: no wider than the field.
                .frame(maxWidth: flight.target == nil ? flight.start.width : nil, alignment: .leading)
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
    /// The chat's motion for everything under it: the send's flight is drawn over it.
    func chatMotion(_ flights: SendFlights) -> some View {
        environment(\.sendFlights, flights)
            .overlay { FlightLayer(flights: flights) }
    }

    /// Ends a message's flight at once when its row is taken away again or its send fails.
    func flightWatch(_ flights: SendFlights, plan: ArrivalPlan, rows: [TimelineRow]) -> some View {
        onChange(of: plan.token) { flights.rowsChanged(rows) }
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

extension View {
    /// Debug builds: plays the scripted turn of `-fixture chat -at motion` (MotionDemo.swift). In a Release build this is nothing.
    @ViewBuilder
    func motionDemo(
        model: AppModel, slot: String, say: @escaping (String) -> Void, scrollUp: @escaping () -> Void, tapPill: @escaping () -> Void
    ) -> some View {
        #if DEBUG
            task { await MotionDemo.run(model: model, slot: slot, say: say, scrollUp: scrollUp, tapPill: tapPill) }
        #else
            self
        #endif
    }
}

// MARK: Following the foot

/// Finds the scroll view the transcript is drawn in, so a glide can move it as a finger does. Setting SwiftUI's scroll position
/// redraws the whole chat for every frame (a long one then glides at a few frames a second).
struct ScrollFinder: UIViewRepresentable {
    let found: (UIScrollView) -> Void

    func makeUIView(context _: Context) -> Probe {
        Probe(found: found)
    }

    func updateUIView(_: Probe, context _: Context) {}

    final class Probe: UIView {
        private let found: (UIScrollView) -> Void

        init(found: @escaping (UIScrollView) -> Void) {
            self.found = found
            super.init(frame: .zero)
            isUserInteractionEnabled = false
            isAccessibilityElement = false
        }

        @available(*, unavailable)
        required init?(coder _: NSCoder) { nil }

        override func didMoveToWindow() {
            super.didMoveToWindow()
            guard window != nil else { return }
            var above = superview
            while let view = above, !(view is UIScrollView) { above = view.superview }
            if let scroll = above as? UIScrollView { found(scroll) }
        }
    }
}

private extension UIScrollView {
    /// The offset that shows the very end, as things stand now.
    var footOffset: CGFloat {
        max(-adjustedContentInset.top, contentSize.height + adjustedContentInset.bottom - bounds.height)
    }
}

/// Calls `frame` on every display frame with how far into the glide it is (see GlideClock), until it says stop.
@MainActor
private final class FootGlideDriver: NSObject {
    private var link: CADisplayLink?
    private var clock = GlideClock()
    private let frame: (Double) -> Bool

    init(frame: @escaping (Double) -> Bool) {
        self.frame = frame
        super.init()
        link = CADisplayLink(target: self, selector: #selector(tick))
        link?.add(to: .main, forMode: .common)
    }

    func stop() {
        link?.invalidate()
        link = nil
    }

    @objc private func tick(_ link: CADisplayLink) {
        if !frame(clock.tick(now: link.timestamp, next: link.targetTimestamp)) { stop() }
    }
}

/// Whether the reader is at the foot of the chat, and how much arrived while they were not (the decision is FootState, in LanternView,
/// where it is tested; this holds it for the views to watch).
@Observable
@MainActor
final class FootTracker {
    /// At the foot (within Foot.slack), or following it.
    private(set) var pinned = true
    /// Messages that came while the reader was reading further up.
    private(set) var unseen = 0
    /// The height of what sits over the message box, so the jump button rests above it.
    private(set) var inset: CGFloat = 0
    @ObservationIgnored var phase: ScrollPhase = .idle
    /// The scroll offset, kept for the motion demo's flick (Debug builds read it; nothing else does).
    @ObservationIgnored var offsetY: CGFloat = 0
    /// The chat is carrying itself to the foot (the growth that comes meanwhile is part of the way there).
    var gliding: Bool { glide != nil }
    @ObservationIgnored private var glide: FootGlideDriver? {
        didSet {
            guard glide == nil else { return }
            drawing?.releaseDraws()
            drawing = nil
        }
    }

    /// Where drawing is held for the tap's glide, until it ends.
    @ObservationIgnored private var drawing: LanternStore.Sync?
    /// The transcript's own scroll view.
    @ObservationIgnored weak var scroll: UIScrollView?
    /// Growth that came while a finger was moving, to follow when the chat rests.
    @ObservationIgnored var growth = GrowthFollow()
    @ObservationIgnored private var state = FootState()
    /// The last plan the chat has been told of (so growth that comes with a row, not yet told of, is left to that row's glide).
    @ObservationIgnored var handled = 0

    /// A new row has just made the chat grow and its glide to the foot is about to start: the growth must not scroll first, or the glide
    /// would begin from where the chat was and pull it back.
    func glideComing(_ plan: ArrivalPlan) -> Bool {
        plan.token != handled && plan.animate && !plan.added.isEmpty && Foot.follows(pinned: pinned, own: plan.own)
    }

    /// A finger dragging, or a fling still running: following would fight it. A finger resting at the foot does not.
    var fingerMoving: Bool { phase == .interacting || phase == .decelerating }

    /// A finger on the chat now, resting or dragging: a glide is its to take over. A fling left over from before is not (the tap
    /// that started the glide stops it).
    var touched: Bool { phase == .tracking || phase == .interacting || scroll?.isTracking == true }

    func scrolled(_ sample: FootState.Sample) {
        state.scrolled(to: sample, byChat: Foot.chatScrolling(gliding: gliding, fingerMoving: touched), byReader: fingerMoving)
        mirror()
    }

    /// The reader is to be left where they are: a view grew under their finger. (The motion demo also stands in for a finger
    /// that scrolled them away.)
    func readerLeft() {
        state.readerLeft()
        mirror()
    }

    func measured(_ height: CGFloat) {
        if abs(height - inset) > 0.5 { inset = height }
    }

    /// The wait to take a reader who was at the foot back to it, after a turn.
    @ObservationIgnored private var turning: Task<Void, Never>?

    /// Turning the phone leaves a reader at the foot above it, more so with the keyboard up, which is put away and brought back
    /// meanwhile (see KeyboardAfterTurn). Once both are done they are taken back.
    func turned(toFoot scroll: @escaping () -> Void) {
        guard pinned || turning != nil else { return }
        turning?.cancel()
        turning = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(1100))
            guard !Task.isCancelled, let self else { return }
            turning = nil
            guard !touched else { return }
            state.jumped()
            mirror()
            scroll()
        }
    }

    /// The scroll view's phase. A reader who takes the chat while it waits to go back keeps the place they scroll to.
    func moved(to new: ScrollPhase) {
        phase = new
        guard new == .interacting else { return }
        turning?.cancel()
        turning = nil
    }

    func arrived(_ plan: ArrivalPlan) -> FootState.Follow {
        let follow = state.arrived(plan)
        mirror()
        return follow
    }

    /// The reader tapped the jump button: pinned at once (as an own send is), then the chat glides to the foot and keeps following what
    /// grows, so it lands on the real foot of a reply that is still streaming, not on the end it had when they tapped.
    func jumped(_ position: Binding<ScrollPosition>, reduce: Bool, holding sync: LanternStore.Sync) {
        state.jumped()
        mirror()
        glideToFoot(position, reduce: reduce)
        // Redrawing a long chat takes far longer than a frame: what arrives during the glide is drawn when it ends.
        guard gliding else { return }
        sync.holdDraws(most: .seconds(GlideClock.longest * 2 * Motion.slow))
        drawing = sync
    }

    /// Carries the chat to the foot, drawing every frame itself: an animated scroll gives no sign of when it is over (SwiftUI
    /// calls its completion before a frame has moved, and landing "exactly" then is the jump), and it keeps to the end the chat
    /// had when it set off. From far up it starts near the foot; a finger takes over at once.
    func glideToFoot(_ position: Binding<ScrollPosition>, reduce: Bool) {
        glide?.stop()
        glide = nil
        guard !reduce, scroll != nil else {
            scrollToFootAtOnce(position)
            return
        }
        var plan: FootGlide?
        var finger = GlideFinger(down: touched)
        glide = FootGlideDriver { [weak self] elapsed in
            guard let self else { return false }
            guard let scroll else {
                glide = nil
                return false
            }
            let seconds = elapsed / Motion.slow
            let way = plan ?? FootGlide(distance: scroll.footOffset - scroll.contentOffset.y, screen: scroll.bounds.height)
            plan = way
            if finger.takes(down: touched, dragging: phase == .interacting) {
                // Not the reader leaving (only a drag away is): if it never drags, the chat goes to the foot once it rests.
                _ = growth.grew(pinned: pinned, fingerMoving: true)
            } else if seconds < FootGlide.duration {
                scroll.contentOffset.y = scroll.footOffset - way.remaining(after: seconds)
                return true
            } else {
                scrollToFootAtOnce(position)
            }
            glide = nil
            return false
        }
    }

    func scrollToFootAtOnce(_ position: Binding<ScrollPosition>) {
        var transaction = Transaction()
        transaction.disablesAnimations = true
        withTransaction(transaction) { position.wrappedValue.scrollTo(edge: .bottom) }
    }

    private func mirror() {
        if pinned != state.pinned { pinned = state.pinned }
        if unseen != state.unseen { unseen = state.unseen }
    }
}

private struct FootFollowing: ViewModifier {
    @Binding var position: ScrollPosition
    let tracker: FootTracker
    let plan: ArrivalPlan
    @Environment(\.accessibilityReduceMotion) private var reduceSetting
    @Environment(\.verticalSizeClass) private var verticalSize

    func body(content: Content) -> some View {
        content
            // For a view in the chat that must stay put when it grows (see WidgetCard).
            .environment(tracker)
            .onChange(of: verticalSize) { tracker.turned { scrollToFootAtOnce() } }
            .onScrollPhaseChange { _, new in
                tracker.moved(to: new)
                guard new == .idle else { return }
                // A reply that grew under a fling is followed once the fling has stopped, if the reader is still at the foot. Asked
                // every time, so that a rest during a glide does not leave the deferral set for a later, unrelated one.
                let follow = tracker.growth.rested(pinned: tracker.pinned)
                if follow, !tracker.gliding { scrollToFootAtOnce() }
            }
            #if DEBUG
                .onScrollGeometryChange(for: CGFloat.self) { $0.contentOffset.y } action: { _, new in tracker.offsetY = new }
            #endif
            .onScrollGeometryChange(for: FootState.Sample.self) { geo in
                FootState.Sample(maxY: geo.visibleRect.maxY, end: geo.contentSize.height + geo.contentInsets.bottom)
            } action: { _, new in
                tracker.scrolled(new)
            }
            // What grows under a reader at the foot (a reply streaming in, a code block landing) is kept in view at once: the newest
            // line is never, for a single frame, under the message box. Not an animation that trails behind it. A reader who has
            // scrolled away (or has a finger dragging) is left alone, and so is a glide to the foot that a new row asked for, which
            // carries the growth with it. Only the content's own height counts: the box or the keyboard moving is not a reply growing.
            .onScrollGeometryChange(for: CGFloat.self) { $0.contentSize.height } action: { old, new in
                guard new > old + 0.5, !tracker.gliding, !tracker.glideComing(plan) else { return }
                if tracker.growth.grew(pinned: tracker.pinned, fingerMoving: tracker.fingerMoving) { scrollToFootAtOnce() }
            }
            .onChange(of: plan.token) {
                defer { tracker.handled = plan.token }
                guard tracker.arrived(plan) == .glide else { return }
                tracker.glideToFoot($position, reduce: Motion.reduced(reduceSetting))
            }
    }

    private func scrollToFootAtOnce() { tracker.scrollToFootAtOnce($position) }
}

extension View {
    /// The chat follows what arrives to its foot while the reader is there (or when the arrival is their own message), and leaves
    /// them where they are otherwise.
    func followsFoot(_ position: Binding<ScrollPosition>, tracker: FootTracker, plan: ArrivalPlan) -> some View {
        modifier(FootFollowing(position: position, tracker: tracker, plan: plan))
    }

    /// Tells the tracker how tall this is (what sits over the message box).
    func measuring(_ tracker: FootTracker) -> some View {
        onGeometryChange(for: CGFloat.self) { $0.size.height } action: { tracker.measured($0) }
    }

    /// A small button over the chat's foot that takes a reader who scrolled up back down to the newest message. Goes after the
    /// safe-area inset it rests above.
    func jumpToLatest(_ tracker: FootTracker, go: @escaping () -> Void) -> some View {
        modifier(JumpToLatest(tracker: tracker, go: go))
    }
}

private struct JumpToLatest: ViewModifier {
    let tracker: FootTracker
    let go: () -> Void
    @Environment(\.theme) private var theme
    @Environment(\.accessibilityReduceMotion) private var reduceSetting

    func body(content: Content) -> some View {
        let reduce = Motion.reduced(reduceSetting)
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
                    // Its own place, as Messages' pill has: a material of its own (so what it floats over never reads through it), a
                    // hairline and a soft shadow, resting above the box.
                    .background(.regularMaterial, in: Capsule())
                    .overlay(Capsule().strokeBorder(theme.line, lineWidth: 0.5))
                    .shadow(color: .black.opacity(0.16), radius: 10, y: 3)
                    .contentShape(Capsule())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(tracker.unseen > 0 ? "Jump to the latest, \(tracker.unseen) new" : "Jump to the latest")
                // Rests just above whatever sits over the box (the box, its cards, the checklist).
                .padding(.bottom, tracker.inset + 12)
                .transition(reduce ? .opacity : .scale(scale: 0.7).combined(with: .opacity))
            }
        }
        .animation(Motion.arrival(reduce: reduce), value: tracker.pinned)
        .animation(Motion.arrival(reduce: reduce), value: tracker.unseen > 0)
    }
}
