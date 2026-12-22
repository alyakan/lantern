import LanternProtocol
import LanternView
import SwiftUI

/// What needs you over the message box, as a card: who asks and the words, and the one button that does the thing (Answer opens the
/// question where the box is, Merge… the Ready to merge sheet, Look the thread). With two or more they stack like iOS
/// notifications: a hint of the next behind the first, "1 of 2", and a swipe sideways to go through them. Nothing but what needs
/// you ever gets a card.
struct ThreadAskStack: View {
    let asks: [ThreadAsk]
    let act: (ThreadAsk) -> Void
    /// The card on show, by its id and not its place: when an earlier one is answered or a new one arrives, this one stays.
    @State private var current: String?
    /// Where it was, for the neighbour to show when it goes.
    @State private var was = 0
    @State private var drag: CGFloat = 0
    @Environment(\.theme) private var theme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        if !asks.isEmpty {
            let at = stackIndex(ids: asks.map(\.id), current: current, was: was)
            let ask = asks[at]
            let behind = min(2, asks.count - 1 - at)
            card(ask, at: at)
                .background(alignment: .bottom) { hints(behind) }
                .offset(x: drag)
                .gesture(swipe(at: at))
                .id(ask.id)
                .transition(.asymmetric(insertion: .move(edge: .trailing).combined(with: .opacity), removal: .opacity))
                .padding(.horizontal, 12)
                .padding(.bottom, 6 + CGFloat(behind) * 7)
                .accessibilityElement(children: .contain)
                // Whatever card is on show is the one the user is on, whether or not they swiped: a later removal keeps it.
                .onChange(of: ask.id, initial: true) { _, id in current = id }
                .onChange(of: at, initial: true) { _, now in was = now }
                .sensoryFeedback(.selection, trigger: at)
                .animation(reduceMotion ? nil : .smooth(duration: 0.3), value: at)
        }
    }

    private func go(to next: Int) {
        guard next >= 0, next < asks.count else { return }
        current = asks[next].id
    }

    private func swipe(at: Int) -> some Gesture {
        DragGesture(minimumDistance: 16)
            .onChanged { g in
                guard abs(g.translation.width) > abs(g.translation.height) else { return }
                // Resists at the ends, where there is nothing further.
                let blocked = (g.translation.width < 0 && at >= asks.count - 1) || (g.translation.width > 0 && at == 0)
                drag = g.translation.width * (blocked ? 0.15 : 0.6)
            }
            .onEnded { g in
                if abs(g.translation.width) > abs(g.translation.height), abs(g.translation.width) > 50 {
                    go(to: at + (g.translation.width < 0 ? 1 : -1))
                }
                withAnimation(reduceMotion ? nil : .smooth(duration: 0.25)) { drag = 0 }
            }
    }

    /// The cards behind, each a little narrower and lower than the one before.
    private func hints(_ count: Int) -> some View {
        ZStack(alignment: .bottom) {
            ForEach((0 ..< count).reversed(), id: \.self) { k in
                RoundedRectangle(cornerRadius: 26, style: .continuous)
                    .fill(theme.surface)
                    .overlay(RoundedRectangle(cornerRadius: 26, style: .continuous).stroke(theme.line, lineWidth: 0.5))
                    .padding(.horizontal, CGFloat(k + 1) * 12)
                    .offset(y: CGFloat(k + 1) * 7)
                    .opacity(1 - Double(k) * 0.35)
            }
        }
        .accessibilityHidden(true)
    }

    // MARK: The card

    private func card(_ ask: ThreadAsk, at: Int) -> some View {
        let failed = ask.kind == .failed
        return layout(ask, at: at, ink: failed ? theme.del : theme.accentInk, tint: failed ? theme.del : theme.accent)
            .padding(.leading, 18).padding(.trailing, 10).padding(.vertical, 12)
            .glassEffect(.regular, in: RoundedRectangle(cornerRadius: 26, style: .continuous))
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
    }
}
