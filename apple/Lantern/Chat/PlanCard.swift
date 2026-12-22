import LanternProtocol
import LanternTweaks
import LanternView
import SwiftUI

/// The plan Claude keeps (its to-do list, or Lantern's checklist), over the message box: one quiet line of text with its steps as
/// small bars, what is being done now and "3 of 5". Never a card: tap it, or pull it up, to see every step (that is a card), and
/// tuck it away again. Gone with no plan, or once every step is done.
struct PlanCard: View {
    let todos: [RemoteTodo]

    #if DEBUG
        @State private var open = Fixture.at == "plan-open"
    #else
        @State private var open = false
    #endif
    @Environment(\.theme) private var theme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// The steps' own height, which the panel grows to (up to a cap, then they scroll).
    @State private var stepsHeight: CGFloat = 0

    var body: some View {
        let p = planOf(todos)
        if p.shows {
            // One card that the line is the foot of: closed it is only the line (the card is clear), open it has grown upward out
            // of the line, the steps fading in one after another, and folding shuts takes them back into it.
            VStack(alignment: .leading, spacing: 0) {
                ScrollView {
                    steps
                        .padding(.horizontal, 14).padding(.top, 12).padding(.bottom, 4)
                        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { stepsHeight = $0 }
                }
                .scrollBounceBehavior(.basedOnSize)
                .frame(height: open ? min(stepsHeight, 280) : 0, alignment: .top)
                .clipped()
                .allowsHitTesting(open)
                .accessibilityHidden(!open)
                Button { toggle(!open) } label: { line(p) }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Plan, \(p.done) of \(p.total) done\(p.current.map { ", now: \($0)" } ?? "")")
                    .accessibilityHint(open ? "Hides the steps" : "Shows every step")
                    .accessibilityAddTraits(.isButton)
            }
            .background {
                RoundedRectangle(cornerRadius: 22, style: .continuous).fill(theme.surface)
                    .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).stroke(theme.line, lineWidth: 0.5))
                    .opacity(open ? 1 : 0)
            }
            .gesture(DragGesture(minimumDistance: 12).onEnded { g in
                guard abs(g.translation.height) > abs(g.translation.width) else { return }
                toggle(g.translation.height < 0)
            })
            .padding(.horizontal, 12)
            .padding(.bottom, 4)
            .sensoryFeedback(.selection, trigger: open)
            // Replay (while tuning, Debug only): fold shut, then open again.
            .onTweakReplay {
                toggle(false)
                Task {
                    try? await Task.sleep(for: .milliseconds(700))
                    toggle(true)
                }
            }
        }
    }

    private func toggle(_ to: Bool) {
        withAnimation(ThreadsMotion.plan(reduced: reduceMotion)) { open = to }
    }

    /// The quiet line: small bars for the steps, then what is under way and how far along.
    private func line(_ p: PlanProgress) -> some View {
        HStack(spacing: 10) {
            bars(p)
            Text(p.current ?? "Plan")
                .font(.lantern(.footnote))
                .foregroundStyle(theme.ink2)
                .lineLimit(1)
            Spacer(minLength: 6)
            Text(p.count)
                .font(.lantern(.footnote).monospacedDigit())
                .foregroundStyle(theme.muted)
            Image(systemName: "chevron.up")
                .font(.system(size: 10, weight: .semibold))
                .foregroundStyle(theme.faint)
                .rotationEffect(.degrees(open ? 180 : 0))
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 8)
        .frame(minHeight: 36)
        .contentShape(Rectangle())
    }

    /// The steps as small bars (a to-do list of more than eight shows eight, scaled).
    private func bars(_ p: PlanProgress) -> some View {
        let all = planSteps(todos)
        return HStack(spacing: 2) {
            ForEach(Array(all.prefix(8).enumerated()), id: \.offset) { _, s in
                Capsule().fill(color(s.state)).frame(width: max(5, 44 / CGFloat(min(all.count, 8))), height: 3)
            }
        }
        .accessibilityHidden(true)
    }

    /// Every step: a dot on a rail, green when done, cyan while under way.
    private var steps: some View {
        let all = planSteps(todos)
        return VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(all.enumerated()), id: \.offset) { i, s in
                HStack(alignment: .top, spacing: 12) {
                    VStack(spacing: 0) {
                        StepDot(n: i + 1, state: s.state).padding(.top, 2)
                        if i < all.count - 1 {
                            Rectangle().fill(s.state == .done ? theme.accent.opacity(0.6) : theme.line).frame(width: 2).frame(maxHeight: .infinity)
                        }
                    }
                    .frame(width: 18)
                    Text(s.text)
                        .font(.lantern(.callout).weight(s.state == .doing ? .semibold : .regular))
                        .foregroundStyle(s.state == .done ? theme.muted : theme.ink)
                        .lineLimit(3)
                        .padding(.bottom, i < all.count - 1 ? 12 : 0)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(s.label)
                // Each step comes in a beat after the one above it, and goes out together.
                .opacity(open ? 1 : 0)
                .offset(y: open || reduceMotion ? 0 : 8)
                .animation(ThreadsMotion.plan(reduced: reduceMotion).delay(open && !reduceMotion ? 0.04 + Double(i) * 0.03 : 0), value: open)
            }
        }
        .padding(.top, 2)
    }

    private func color(_ s: PlanStepState) -> Color {
        switch s {
        // As the Mac's bar: saffron for what is done, the same half-lit for the step under way, the track colour ahead.
        case .done: theme.accent
        case .doing: theme.accent.opacity(0.5)
        case .ahead: theme.line
        }
    }
}

/// A step's mark: a saffron tick when done, a saffron ring while under way, its number in a grey ring ahead.
private struct StepDot: View {
    let n: Int
    let state: PlanStepState
    @Environment(\.theme) private var theme

    var body: some View {
        ZStack {
            switch state {
            case .done:
                Circle().fill(theme.accent)
                Image(systemName: "checkmark").font(.system(size: 9, weight: .heavy)).foregroundStyle(theme.onAccent)
            case .doing:
                Circle().stroke(theme.accent, lineWidth: 2)
                Circle().fill(theme.accent).frame(width: 6, height: 6)
            case .ahead:
                Circle().stroke(theme.line, lineWidth: 1.5)
                Text("\(n)").font(.system(size: 9, weight: .semibold).monospacedDigit()).foregroundStyle(theme.faint)
            }
        }
        .frame(width: 18, height: 18)
    }
}
