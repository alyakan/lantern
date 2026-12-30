import SwiftUI
import UIKit
import WebKit

// When each message was said, on demand: a pull to the left moves the chat aside and shows the times down its right edge, and
// letting go puts it back, as Messages does it.

/// How far the chat is pulled aside. The rows only watch `showing`, which changes twice a pull; the distance moves one layer.
@Observable
@MainActor
final class TimesPull {
    fileprivate(set) var x: CGFloat = 0
    fileprivate(set) var showing = false

    /// Whether a finger that went from `start` to `now` pulls to the left, and isn't scrolling: up to about a third of a right angle
    /// off the level.
    static func isPull(from start: CGPoint, to now: CGPoint) -> Bool {
        let left = start.x - now.x
        return left > 0 && left > abs(now.y - start.y) * 1.5
    }
}

extension EnvironmentValues {
    /// The pull of the chat the row is in (nil: it is somewhere that has none).
    @Entry var timesPull: TimesPull?
}

/// How the times are laid out past the chat's right edge.
private enum TimesRoom {
    /// Between a row and its time.
    static let gap: CGFloat = 12
    /// As wide as the widest time ("10:48 PM") at the usual text size.
    static let time: CGFloat = 54
    /// The largest text the times are drawn in: larger, they would push the messages out of sight.
    static let largest = DynamicTypeSize.accessibility1
}

extension View {
    /// A pull to the left anywhere in this chat shows the times. Goes on the scroll view the rows are in.
    func pullsForTimes() -> some View { modifier(PullsForTimes()) }
}

private struct PullsForTimes: ViewModifier {
    @State private var pull = TimesPull()
    @ScaledMetric(relativeTo: .caption) private var time = TimesRoom.time
    @Environment(\.accessibilityReduceMotion) private var reduceSetting

    func body(content: Content) -> some View {
        content
            .environment(\.timesPull, pull)
            .gesture(LeftwardPan { moved in
                pull.showing = true
                pull.x = pulled(moved)
            } ended: {
                withAnimation(Motion.arrival(reduce: Motion.reduced(reduceSetting))) { pull.x = 0 } completion: {
                    // Pulled again before it was back: that pull has the times now.
                    if pull.x == 0 { pull.showing = false }
                }
            })
    }

    /// With the finger until the times are all in view, then harder and harder to pull.
    private func pulled(_ moved: CGFloat) -> CGFloat {
        let room = min(time, TimesRoom.time * 1.7) + TimesRoom.gap
        guard moved > room else { return max(0, moved) }
        return room + (moved - room) * 0.12
    }
}

/// The rows, moved aside by the pull.
struct PulledAside: ViewModifier {
    @Environment(\.timesPull) private var pull

    func body(content: Content) -> some View {
        content.offset(x: -(pull?.x ?? 0))
    }
}

/// A row and its time: past the right edge while the chat is pulled aside, and always there for VoiceOver, after the row.
struct TimeBeside: ViewModifier {
    let at: Int?
    /// It is the reader's own message, sent; what the agent says is finished.
    let mine: Bool
    @Environment(\.timesPull) private var pull
    @Environment(\.theme) private var theme

    func body(content: Content) -> some View {
        content
            .frame(maxWidth: .infinity, alignment: .leading)
            // By the last line of a reply, which may be longer than the screen.
            .overlay(alignment: mine ? .trailing : .bottomTrailing) {
                if let at, pull?.showing == true {
                    Text(clockTime(at))
                        .font(.lantern(.caption).monospacedDigit())
                        .foregroundStyle(theme.muted)
                        .dynamicTypeSize(...TimesRoom.largest)
                        .fixedSize()
                        // No width of its own, so it starts where the row ends.
                        .frame(width: 0, alignment: .leading)
                        .offset(x: TimesRoom.gap)
                        .accessibilityHidden(true)
                        .transition(.opacity)
                }
            }
            .overlay(alignment: .bottom) {
                if let at {
                    Color.clear
                        .frame(height: 1)
                        .allowsHitTesting(false)
                        .accessibilityElement()
                        .accessibilityLabel("\(mine ? "Sent" : "Finished") at \(clockTime(at))")
                        .accessibilitySortPriority(-1)
                }
            }
    }
}

/// A finger pulling to the left. It leaves alone what is not its own: a scroll up or down, code or a table that scrolls sideways,
/// a live view, and words being selected.
private struct LeftwardPan: UIGestureRecognizerRepresentable {
    /// How far to the left, in points.
    let moved: (CGFloat) -> Void
    let ended: () -> Void

    func makeUIGestureRecognizer(context: Context) -> UIPanGestureRecognizer {
        let pan = UIPanGestureRecognizer()
        pan.maximumNumberOfTouches = 1
        pan.delegate = context.coordinator
        return pan
    }

    func handleUIGestureRecognizerAction(_ pan: UIPanGestureRecognizer, context _: Context) {
        switch pan.state {
        case .began, .changed: moved(-pan.translation(in: pan.view).x)
        case .ended, .cancelled, .failed: ended()
        default: break
        }
    }

    func makeCoordinator(converter _: CoordinateSpaceConverter) -> Coordinator { Coordinator() }

    final class Coordinator: NSObject, UIGestureRecognizerDelegate {
        /// Where the finger came down, in the recognizer's view.
        private var began: CGPoint?

        func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
            guard let pan = recognizer as? UIPanGestureRecognizer, let view = pan.view else { return false }
            let now = pan.location(in: view)
            // From where the finger came down: the pan's own translation has only the way it mostly went.
            let start = began ?? now
            guard TimesPull.isPull(from: start, to: now) else { return false }
            let touched = view.hitTest(start, with: nil)
            return !sequence(first: touched, next: { $0?.superview }).contains { Self.takesIt($0) }
        }

        /// The chat's own scroll waits until this pull is ruled out, which the first points a finger moves settle: so the two never
        /// race for it, the list holds still while it is pulled aside, and a scroll is only ever a scroll. Not while the list
        /// glides: a finger then has it at once.
        func gestureRecognizer(_: UIGestureRecognizer, shouldBeRequiredToFailBy other: UIGestureRecognizer) -> Bool {
            guard let scroll = other.view as? UIScrollView, other === scroll.panGestureRecognizer else { return false }
            return !scroll.isDecelerating && !Self.scrollsSideways(scroll)
        }

        func gestureRecognizer(_ recognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
            if recognizer.numberOfTouches == 0 { began = touch.location(in: recognizer.view) }
            return true
        }

        /// The view under the finger has its own use for a pull to the left.
        private static func takesIt(_ view: UIView?) -> Bool {
            switch view {
            case is WKWebView: true
            case let text as UITextView: text.selectedRange.length > 0 || scrollsSideways(text)
            case let scroll as UIScrollView: scrollsSideways(scroll)
            default: false
            }
        }

        private static func scrollsSideways(_ view: UIScrollView) -> Bool {
            view.isScrollEnabled && view.contentSize.width > view.bounds.width + 1
        }
    }
}
