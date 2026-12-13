import LanternStore
import LanternView
import SwiftUI

/// What the Needs you card turns into when nothing needs you, so the page keeps its shape: "All clear", what is at work and what
/// it is doing (a tap opens it), and the chat that finished last. Blue as the working mark, where the other is saffron.
struct CalmCard: View {
    let calm: Calm
    let now: Int
    /// Opens a chat by its slot.
    let open: (String) -> Void
    @Environment(\.theme) private var theme

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 6) {
                Text(calm.kicker)
                    .font(.system(size: 13, weight: .bold))
                    .tracking(0.6)
                    .textCase(.uppercase)
                    .foregroundStyle(theme.working)
                    .lineLimit(1)
                Text(calm.title)
                    .font(.system(size: 22, weight: .bold))
                    .foregroundStyle(theme.ink)
            }
            .accessibilityElement(children: .combine)
            if !calm.running.isEmpty {
                VStack(alignment: .leading, spacing: 10) {
                    ForEach(calm.running, id: \.slot) { run in
                        Button { open(run.slot) } label: { runRow(run) }
                            .buttonStyle(.plain)
                    }
                    if calm.more > 0 {
                        Text(calm.more == 1 ? "and 1 more working" : "and \(calm.more) more working")
                            .font(.lantern(.footnote))
                            .foregroundStyle(theme.muted)
                            .padding(.leading, 18)
                    }
                }
            }
            if let last = calm.last {
                Button { open(last.slot) } label: {
                    HStack(spacing: 6) {
                        Text("Last finished")
                            .foregroundStyle(theme.muted)
                        Text(last.title)
                            .foregroundStyle(theme.ink2)
                            .lineLimit(1)
                        Spacer(minLength: 4)
                        Text(shortWhen(last.at, now: now) ?? "")
                            .foregroundStyle(theme.muted)
                    }
                    .font(.lantern(.footnote))
                    .padding(.top, 10)
                    .overlay(alignment: .top) { Rectangle().fill(theme.line).frame(height: 1) }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Last finished: \(last.title)")
            }
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            LinearGradient(colors: [theme.working.opacity(0.16), theme.surface], startPoint: .top, endPoint: UnitPoint(x: 0.5, y: 0.75)),
            in: RoundedRectangle(cornerRadius: 26, style: .continuous)
        )
    }

    private func runRow(_ run: CalmRun) -> some View {
        HStack(alignment: .top, spacing: 9) {
            ZStack { WorkingDot(color: theme.working) }.frame(width: 9, height: 20)
            VStack(alignment: .leading, spacing: 2) {
                Text(run.title)
                    .font(.lantern(.body))
                    .foregroundStyle(theme.ink)
                    .lineLimit(1)
                Text(run.line)
                    .font(.lantern(.footnote))
                    .foregroundStyle(theme.muted)
                    .lineLimit(1)
            }
            Spacer(minLength: 0)
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens the chat")
    }
}

/// Where what waits is answered: one sheet that goes through it, each answered decision giving its place to the next.
struct DecideSheetModifier: ViewModifier {
    @Binding var deciding: DecideRequest?
    @Environment(AppModel.self) private var model

    func body(content: Content) -> some View {
        content.sheet(isPresented: Binding(get: { deciding != nil }, set: { if !$0 { deciding = nil } })) {
            if let current = deciding {
                DecideSheet(request: $deciding, current: current)
                    .id(current.requestId)
                    .transition(.asymmetric(insertion: .move(edge: .trailing).combined(with: .opacity), removal: .move(edge: .leading).combined(with: .opacity)))
                    .animation(.smooth(duration: 0.35), value: current.requestId)
                    .themed()
                    .environment(model)
                    .presentationDetents([.medium, .large])
                    .presentationDragIndicator(.visible)
            }
        }
    }
}

extension View {
    func decideSheet(_ deciding: Binding<DecideRequest?>) -> some View {
        modifier(DecideSheetModifier(deciding: deciding))
    }
}
