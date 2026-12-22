import LanternProtocol
import LanternStore
import LanternView
import SwiftUI

/// Over a coordinator's message box, as the Mac's line shows its threads: a row of pills, one per open thread, that scrolls sideways
/// when there are many. Each has a dot for how the thread stands, its name, the step it is on, and a thin bar of how far its own
/// checklist has got (no bar for a thread with no checklist). A tap opens the thread on top of this chat.
struct ThreadPillsRow: View {
    let pills: [ThreadPill]
    let open: (String) -> Void
    @Environment(\.theme) private var theme

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(pills) { pill in
                    Button { open(pill.slot) } label: { ThreadPillView(pill: pill) }
                        .buttonStyle(.plain)
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel("\(pill.title), \(pill.text)")
                        .accessibilityValue(pill.fraction.map { "\(Int($0 * 100)) percent of its steps done" } ?? "")
                        .accessibilityHint("Opens this thread")
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 2)
        }
        .scrollClipDisabled()
        .padding(.top, 6)
    }
}

private struct ThreadPillView: View {
    let pill: ThreadPill
    @Environment(\.theme) private var theme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var beat = false

    private var dotColor: Color {
        switch pill.dot {
        case .working: theme.working
        case .parked: theme.muted
        case .needsYou: theme.accent
        case .done: theme.done
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            HStack(spacing: 6) {
                Circle()
                    .fill(dotColor)
                    .frame(width: 8, height: 8)
                    .opacity(pill.dot == .working && !reduceMotion && beat ? 0.35 : 1)
                    .animation(pill.dot == .working && !reduceMotion ? .easeInOut(duration: 1.0).repeatForever(autoreverses: true) : nil, value: beat)
                Text(pill.title)
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(theme.ink)
                    .lineLimit(1)
            }
            Text(pill.text)
                .font(.system(size: 11.5))
                .foregroundStyle(pill.dot == .needsYou ? theme.accentInk : theme.ink2)
                .lineLimit(1)
            if let fraction = pill.fraction {
                GeometryReader { proxy in
                    ZStack(alignment: .leading) {
                        Capsule().fill(theme.line)
                        Capsule().fill(dotColor).frame(width: max(3, proxy.size.width * fraction))
                    }
                }
                .frame(height: 3)
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 9)
        .frame(width: 176, alignment: .leading)
        .background(theme.raised, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(pill.dot == .needsYou ? theme.accent.opacity(0.55) : .clear, lineWidth: 1))
        .contentShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .onAppear { beat = true }
    }
}
