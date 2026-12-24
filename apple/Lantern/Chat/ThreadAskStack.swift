import LanternProtocol
import LanternView
import SwiftUI

/// What needs you over the message box, as a card: who asks and the words, and the one button that does the thing (Answer opens the
/// question where the box is, Merge… the Ready to merge sheet, Look the thread). With two or more they are a deck: the cards behind
/// peek out below the first, a little smaller; a swipe (or Next) sends the front one off to the side and the next comes forward,
/// and answering one lifts it away and brings the next up. Every card is a real view that keeps its place in the deck, so each
/// move is the card going where it goes, not one swapped for another. Nothing but what needs you ever gets a card.
/// Reduce Motion: no card travels; they cross-fade.
struct ThreadAskStack: View {
    let asks: [ThreadAsk]
    let act: (ThreadAsk) -> Void
    /// The card on show, by its id and not its place: when an earlier one is answered or a new one arrives, this one stays.
    @State private var current: String?
    /// Where it was, for the neighbour to show when it goes.
    @State private var was = 0
    /// How far the front card is dragged sideways (resisted at the ends).
    @State private var drag: CGFloat = 0
    /// Each card's own height, so the deck is as tall as the card in front and the ones behind are cut to match.
    @State private var heights: [String: CGFloat] = [:]
    @Environment(\.theme) private var theme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    /// The distance of a drag that carries the front card right out of the deck.
    private let reach: CGFloat = 240

    var body: some View {
        // Outside the check for asks: it must still see the last one go.
        Group { deck }
            .onChange(of: asks.map(\.id)) { _, ids in heights = keepingCards(heights, ids: ids) }
    }

    @ViewBuilder
    private var deck: some View {
        if !asks.isEmpty {
            let at = stackIndex(ids: asks.map(\.id), current: current, was: was)
            let behind = min(2, asks.count - 1 - at)
            let peek = ThreadsMotion.peek
            // The deck as tall as its front card; the cards behind show below it by their peek.
            let front = heights[asks[at].id]
            // Only the cards that can be seen: one gone before the front, and two behind it.
            let window = Array(asks.enumerated().filter { $0.offset >= at - 1 && $0.offset <= at + 2 })
            ZStack(alignment: .top) {
                ForEach(window, id: \.element.id) { i, ask in
                    layer(ask, index: i, at: at, front: front)
                }
            }
            .frame(height: front, alignment: .top)
            .contentShape(Rectangle())
            .gesture(swipe(at: at))
            .padding(.horizontal, 12)
            .padding(.bottom, 6 + CGFloat(behind) * peek)
            // Whatever card is on show is the one the user is on, whether or not they swiped: a later removal keeps it.
            .onChange(of: asks[at].id, initial: true) { _, id in current = id }
            .onChange(of: at, initial: true) { _, now in was = now }
            .sensoryFeedback(.selection, trigger: at)
            // Going through the deck, and cards coming and going, each with its own spring.
            .animation(ThreadsMotion.stack(reduced: reduceMotion), value: at)
            .animation(ThreadsMotion.card(reduced: reduceMotion), value: asks.map(\.id))
        }
    }

    private func go(to next: Int) {
        guard next >= 0, next < asks.count else { return }
        current = asks[next].id
    }

    // MARK: The deck

    /// The drag as a share of the way out of the deck: positive going forward (leftwards), negative coming back.
    private var progress: CGFloat { max(-1, min(1, -drag / reach)) }

    /// How far along the deck a card is: its place in the deck less how far the front card has been dragged. 0 is the front,
    /// 1 the one behind it, below 0 one that has gone.
    private func depth(index: Int, at: Int) -> Double {
        Double(index - at) - Double(progress)
    }

    /// A card's place in the deck for its depth `e`: gone to the left once it has left, in front at 0, then each one behind
    /// lower and a little smaller. Between two depths it is between the two places, which is what follows a finger.
    private func pose(_ e: Double) -> (x: CGFloat, y: CGFloat, scale: CGFloat, turn: Double, fade: Double) {
        let peek = ThreadsMotion.peek, shrink = ThreadsMotion.shrink
        if reduceMotion { return (0, 0, 1, 0, abs(e) < 0.5 ? 1 : 0) }
        if e <= -1 { return (-reach, 0, 1, -6, 0) }
        if e < 0 {
            let k = e + 1
            return (-reach * (1 - k), 0, 1, -6 * (1 - k), k)
        }
        let d = min(e, 2.4)
        let fade = d < 1 ? 1 : d < 2 ? 0.75 : 0.45 * max(0, 2.4 - d) / 0.4
        return (0, peek * d, 1 - shrink * d, 0, fade)
    }

    @ViewBuilder
    private func layer(_ ask: ThreadAsk, index i: Int, at: Int, front: CGFloat?) -> some View {
        let e = depth(index: i, at: at)
        let p = pose(e)
        let isFront = i == at
        card(ask, at: i, e: e)
            .fixedSize(horizontal: false, vertical: true)
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height in
                // A card on its way out may still be measured: only one that is still asked is kept.
                if asks.contains(where: { $0.id == ask.id }) { heights[ask.id] = height }
            }
            // The ones behind are cut to the front card's height, so a taller one doesn't show its edge below.
            .frame(height: isFront ? nil : front, alignment: .top)
            .scaleEffect(p.scale, anchor: .bottom)
            .rotationEffect(.degrees(p.turn), anchor: .bottomLeading)
            .offset(x: p.x, y: p.y)
            .opacity(p.fade)
            .zIndex(-abs(e))
            .allowsHitTesting(isFront)
            .accessibilityHidden(!isFront)
            .transition(reduceMotion ? .opacity : .asymmetric(
                insertion: .offset(y: 14).combined(with: .scale(scale: 0.96, anchor: .bottom)).combined(with: .opacity),
                removal: .offset(y: -10).combined(with: .scale(scale: 0.94, anchor: .bottom)).combined(with: .opacity)
            ))
    }

    private func swipe(at: Int) -> some Gesture {
        DragGesture(minimumDistance: 16)
            .onChanged { g in
                guard abs(g.translation.width) > abs(g.translation.height) else { return }
                // Resists at the ends, where there is nothing further.
                let blocked = (g.translation.width < 0 && at >= asks.count - 1) || (g.translation.width > 0 && at == 0)
                drag = g.translation.width * (blocked ? 0.15 : 1)
            }
            .onEnded { g in
                let across = abs(g.translation.width) > abs(g.translation.height)
                let far = abs(g.translation.width) > 50 || abs(g.predictedEndTranslation.width) > 120
                withAnimation(ThreadsMotion.stack(reduced: reduceMotion)) {
                    if across, far { go(to: at + (g.translation.width < 0 ? 1 : -1)) }
                    drag = 0
                }
            }
    }

    // MARK: The card

    private func card(_ ask: ThreadAsk, at: Int, e: Double) -> some View {
        let failed = ask.kind == .failed
        let words = max(0, 1 - abs(e) * 1.6)
        return layout(ask, at: at, ink: failed ? theme.del : theme.accentInk, tint: failed ? theme.del : theme.accent)
            .padding(.leading, 18).padding(.trailing, 10).padding(.vertical, 12)
            // Its words show only as it comes to the front: behind, it is just the edge of a card.
            .opacity(words)
            .frame(maxWidth: .infinity)
            .background {
                if e > 0.01 { RoundedRectangle(cornerRadius: 26, style: .continuous).fill(theme.surface).overlay(RoundedRectangle(cornerRadius: 26, style: .continuous).stroke(theme.line, lineWidth: 0.5)) }
            }
            .glassEffect(theme.overChat, in: RoundedRectangle(cornerRadius: 26, style: .continuous))
    }

    private func kicker(_ ask: ThreadAsk, at: Int, ink: Color) -> some View {
        HStack(spacing: 6) {
            Text(ask.kicker)
                .font(.lantern(.caption).weight(.bold))
                .tracking(0.4)
                .foregroundStyle(ink)
                .lineLimit(1)
            if asks.count > 1 {
                Text("\(at + 1) of \(asks.count)")
                    .font(.lantern(.caption).monospacedDigit())
                    .foregroundStyle(theme.muted)
                    .lineLimit(1)
                    .fixedSize()
                    .contentTransition(.numericText())
            }
        }
    }

    private func button(_ ask: ThreadAsk, tint: Color) -> some View {
        Button { act(ask) } label: {
            Text(ask.action.label).font(.lantern(.callout).weight(.semibold)).lineLimit(1).fixedSize()
        }
        .buttonBorderShape(.capsule)
        .controlSize(.regular)
        .buttonStyle(.borderedProminent)
        .tint(tint)
        .foregroundStyle(ask.kind == .failed ? Color.white : theme.onAccent)
    }

    @ViewBuilder
    private func layout(_ ask: ThreadAsk, at: Int, ink: Color, tint: Color) -> some View {
        if dynamicTypeSize.isAccessibilitySize {
            // The words take the width; the button goes under them.
            VStack(alignment: .leading, spacing: 10) {
                texts(ask, at: at, ink: ink, lines: 4)
                button(ask, tint: tint)
            }
        } else {
            HStack(alignment: .center, spacing: 12) {
                texts(ask, at: at, ink: ink, lines: 2)
                Spacer(minLength: 4)
                button(ask, tint: tint)
            }
        }
    }

    private func texts(_ ask: ThreadAsk, at: Int, ink: Color, lines: Int) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            kicker(ask, at: at, ink: ink)
            Text(ask.text)
                .font(.lantern(.body).weight(.semibold))
                .foregroundStyle(theme.ink)
                .lineLimit(lines)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
        // On the words themselves, which VoiceOver reads as one element (an action on the container around the card and its
        // button may never be offered): swipe up or down to adjust, or pick the action from the rotor.
        .accessibilityValue(asks.count > 1 ? "\(at + 1) of \(asks.count)" : "")
        .accessibilityHint(asks.count > 1 ? "Swipe up or down for the next card" : "")
        .accessibilityAdjustableAction { direction in
            switch direction {
            case .increment: go(to: at + 1)
            case .decrement: go(to: at - 1)
            @unknown default: break
            }
        }
        .accessibilityAction(named: "Next card") { go(to: at + 1) }
        .accessibilityAction(named: "Previous card") { go(to: at - 1) }
        // The words alone: a drag still moves the deck, and a hold on them never presses the card's button.
        .copies([("Copy", ask.copyText)], margin: 10)
    }
}
