import SwiftUI

/// A card with two sides, turned over like one in the hand. It knows nothing of what is on it or of the page it is on: whoever holds it
/// says which side is up, and animates the change (`FlipCard.turn`).
///
/// Its top edge stays where it is while its height goes from one side's to the other's. The back is only built while it can be seen.
/// Reduce Motion: the sides cross-fade.
struct FlipCard<Front: View, Back: View>: View {
    let turned: Bool
    @ViewBuilder var front: Front
    @ViewBuilder var back: Back
    @Environment(\.accessibilityReduceMotion) private var reduceSetting

    var body: some View {
        FlipSides(progress: turned ? 1 : 0, fades: Motion.reduced(reduceSetting), front: front, back: back)
    }
}

extension Motion {
    /// A card turning over: unhurried enough to be followed, and it settles without bouncing.
    static func turn(reduce: Bool) -> Animation {
        reduce ? .easeInOut(duration: 0.25 * slow) : .spring(duration: 0.6 * slow, bounce: 0)
    }
}

private struct FlipSides<Front: View, Back: View>: View, Animatable {
    /// 0: the front is up. 1: the back is.
    var progress: Double
    let fades: Bool
    let front: Front
    let back: Back

    var animatableData: Double {
        get { progress }
        set { progress = newValue }
    }

    var body: some View {
        FlipLayout(progress: progress) {
            side(front, angle: 180 * progress, shown: fades ? 1 - progress : progress < 0.5 ? 1 : 0)
                .accessibilityHidden(progress >= 0.5)
            if progress > 0 {
                side(back, angle: 180 * (progress - 1), shown: fades ? progress : progress < 0.5 ? 0 : 1)
                    .accessibilityHidden(progress < 0.5)
                    .transition(.identity)
            }
        }
    }

    private func side(_ content: some View, angle: Double, shown: Double) -> some View {
        content
            // As tall as the card is just now, whatever the side itself asks for: the rest of it comes into view as the card grows.
            .frame(minHeight: 0, maxHeight: .infinity, alignment: .top)
            .modifier(FlipFace())
            .modifier(TurnEffect(angle: fades ? 0 : angle))
            .opacity(shown)
            .allowsHitTesting(shown > 0.99)
    }
}

/// What both sides are made of.
struct FlipFace: ViewModifier {
    @Environment(\.theme) private var theme
    @Environment(\.overApp) private var overApp

    func body(content: Content) -> some View {
        let shape = RoundedRectangle(cornerRadius: 24, style: .continuous)
        content
            .background(theme.card(overApp: overApp))
            .clipShape(shape)
            .overlay(shape.strokeBorder(theme.line, lineWidth: 1))
    }
}

/// Both sides in one place, as wide as offered and as tall as the turn has come: from the front's height to the back's.
private struct FlipLayout: Layout {
    var progress: Double

    var animatableData: Double {
        get { progress }
        set { progress = newValue }
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache _: inout ()) -> CGSize {
        let sizes = subviews.map { $0.sizeThatFits(ProposedViewSize(width: proposal.width, height: nil)) }
        guard let front = sizes.first else { return .zero }
        let back = sizes.count > 1 ? sizes[1] : front
        return CGSize(width: proposal.width ?? max(front.width, back.width), height: front.height + (back.height - front.height) * min(max(progress, 0), 1))
    }

    func placeSubviews(in bounds: CGRect, proposal _: ProposedViewSize, subviews: Subviews, cache _: inout ()) {
        for side in subviews { side.place(at: bounds.origin, proposal: ProposedViewSize(bounds.size)) }
    }
}

/// Turned about its upright middle, seen from a fixed distance (a system rotation's depth goes with the view's size, and a long reply is
/// very tall), and drawn a little smaller half way so its near edge keeps inside the page.
private struct TurnEffect: GeometryEffect {
    var angle: Double

    var animatableData: Double {
        get { angle }
        set { angle = newValue }
    }

    func effectValue(size: CGSize) -> ProjectionTransform {
        guard angle != 0 else { return ProjectionTransform() }
        let turn = angle * .pi / 180
        let middle = CGPoint(x: size.width / 2, y: min(size.height / 2, 240))
        var t = CATransform3DIdentity
        t.m34 = -1 / max(1000, size.width * 2.6)
        t = CATransform3DRotate(t, turn, 0, 1, 0)
        let small = 1 - 0.05 * abs(sin(turn))
        t = CATransform3DScale(t, small, small, 1)
        t = CATransform3DTranslate(t, -middle.x, -middle.y, 0)
        return ProjectionTransform(t).concatenating(ProjectionTransform(CGAffineTransform(translationX: middle.x, y: middle.y)))
    }
}
