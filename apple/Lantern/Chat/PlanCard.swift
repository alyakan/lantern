import LanternProtocol
import LanternView
import SwiftUI

/// The plan Claude keeps (its to-do list, or Lantern's checklist), over the message box: one slim line with its steps as
/// segments, what is being done now and "3 of 5"; tap it, or pull it up, to see every step, and tuck it away again. Gone with
/// no plan, or once every step is done (the RN app's PlanCard).
struct PlanCard: View {
    let todos: [RemoteTodo]

    #if DEBUG
        @State private var open = Fixture.at == "plan-open"
    #else
        @State private var open = false
    #endif
    @Environment(\.theme) private var theme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        let p = planOf(todos)
        if p.shows {
            VStack(alignment: .leading, spacing: 0) {
                Button { toggle(!open) } label: { line(p) }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Plan, \(p.done) of \(p.total) done\(p.current.map { ", now: \($0)" } ?? "")")
                    .accessibilityHint(open ? "Hides the steps" : "Shows every step")
                    .accessibilityAddTraits(.isButton)
                if open {
                    ScrollView {
                        steps.padding(.horizontal, 14).padding(.bottom, 12)
                    }
                    .scrollBounceBehavior(.basedOnSize)
                    .frame(maxHeight: 280)
                    .fixedSize(horizontal: false, vertical: true)
                    .transition(.opacity)
                }
            }
            .background(theme.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(theme.line, lineWidth: 0.5))
            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
            .gesture(DragGesture(minimumDistance: 12).onEnded { g in
                guard abs(g.translation.height) > abs(g.translation.width) else { return }
                toggle(g.translation.height < 0)
            })
            .padding(.horizontal, 12)
            .padding(.bottom, 6)
            .sensoryFeedback(.selection, trigger: open)
        }
    }

    private func toggle(_ to: Bool) {
        withAnimation(reduceMotion ? nil : .smooth(duration: 0.3)) { open = to }
    }

    /// The slim line: segments, then what is under way and how far along.
    private func line(_ p: PlanProgress) -> some View {
        VStack(alignment: .leading, spacing: 9) {
            HStack(spacing: 3) {
                ForEach(Array(planSteps(todos).enumerated()), id: \.offset) { _, s in
                    Capsule().fill(color(s.state)).frame(height: 4)
                }
            }
            HStack(spacing: 8) {
                Text(p.current ?? "Plan")
                    .font(.lantern(.callout).weight(.semibold))
                    .foregroundStyle(theme.ink)
                    .lineLimit(1)
                Spacer(minLength: 6)
                Text(p.count)
                    .font(.lantern(.footnote).monospacedDigit())
                    .foregroundStyle(theme.muted)
                Image(systemName: "chevron.up")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(theme.faint)
                    .rotationEffect(.degrees(open ? 180 : 0))
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 11)
        .contentShape(Rectangle())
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
                            Rectangle().fill(s.state == .done ? theme.done.opacity(0.6) : theme.line).frame(width: 2).frame(maxHeight: .infinity)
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
            }
        }
        .padding(.top, 2)
    }

    private func color(_ s: PlanStepState) -> Color {
        switch s {
        case .done: theme.done
        case .doing: theme.working
        case .ahead: theme.line
        }
    }
}

/// A step's mark: a green tick when done, a cyan ring while under way, its number in a grey ring ahead.
private struct StepDot: View {
    let n: Int
    let state: PlanStepState
    @Environment(\.theme) private var theme

    var body: some View {
        ZStack {
            switch state {
            case .done:
                Circle().fill(theme.done)
                Image(systemName: "checkmark").font(.system(size: 9, weight: .heavy)).foregroundStyle(theme.ground)
            case .doing:
                Circle().stroke(theme.working, lineWidth: 2)
                Circle().fill(theme.working).frame(width: 6, height: 6)
            case .ahead:
                Circle().stroke(theme.line, lineWidth: 1.5)
                Text("\(n)").font(.system(size: 9, weight: .semibold).monospacedDigit()).foregroundStyle(theme.faint)
            }
        }
        .frame(width: 18, height: 18)
    }
}
