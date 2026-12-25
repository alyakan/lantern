import LanternView
import SwiftUI

/// Allowing takes a swipe, so a stray tap in a pocket can't run something on the Mac: a saffron knob dragged along its track. Let
/// go short of the end, it springs back; past it, the track fills and closes to a check while the answer goes. VoiceOver allows
/// it with its own action. Give it a new `id` to bring a fresh one back after an answer that didn't go.
struct SwipeToAllow: View {
    var label = "Swipe to allow"
    var doneLabel = "Allowed"
    var compact = false
    /// The track's colour, where the default (saffron's soft tint) is what it sits on.
    var trackColor: Color?
    let onAllow: () -> Void
    @Environment(\.theme) private var theme
    @State private var dx: CGFloat = 0
    @State private var allowed = false

    private var height: CGFloat { compact ? 52 : 60 }
    private var knob: CGFloat { height - 8 }

    var body: some View {
        GeometryReader { geo in
            let room = max(0, geo.size.width - knob - 8)
            let progress = allowed ? 1 : swipeProgress(Double(dx), track: Double(room))
            ZStack(alignment: .leading) {
                Capsule().fill(trackColor ?? theme.accentSoft)
                // What has been swiped over fills in saffron behind the knob.
                Capsule()
                    .fill(theme.accent.opacity(allowed ? 1 : 0.35))
                    .frame(width: knob + 8 + (allowed ? room : dx))
                Text(allowed ? doneLabel : label)
                    .font(.lantern(.callout).weight(.semibold))
                    .foregroundStyle(allowed ? theme.onAccent : theme.accentInk)
                    .opacity(allowed ? 1 : 1 - progress * 1.4)
                    .lineLimit(1)
                    .minimumScaleFactor(0.5)
                    .frame(maxWidth: .infinity)
                    // Clear of the knob while dragging; centred in the free part of the track.
                    .padding(.leading, allowed ? 0 : knob + 8)
                    .padding(.trailing, allowed ? 0 : 12)
                Circle()
                    .fill(allowed ? theme.onAccent : theme.accent)
                    .frame(width: knob, height: knob)
                    .overlay {
                        Image(systemName: allowed ? "checkmark" : "arrow.right")
                            .font(.system(size: compact ? 17 : 19, weight: .bold))
                            .foregroundStyle(allowed ? theme.accent : theme.onAccent)
                            .contentTransition(.symbolEffect(.replace))
                    }
                    .shadow(color: .black.opacity(0.15), radius: 3, y: 1)
                    .padding(4)
                    .offset(x: allowed ? room : dx)
                    .gesture(drag(room))
            }
        }
        .frame(height: height)
        .sensoryFeedback(.success, trigger: allowed) { _, now in now }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(allowed ? doneLabel : label)
        .accessibilityAddTraits(.isButton)
        .accessibilityAction { allow() }
        #if DEBUG
            // `-autoallow YES`: swipes itself two seconds after it appears, for screen recordings (nothing can tap in a simulator here).
            .task {
                guard Fixture.requested != nil, UserDefaults.standard.bool(forKey: "autoallow") else { return }
                try? await Task.sleep(for: .seconds(2))
                allow()
            }
        #endif
    }

    private func drag(_ room: CGFloat) -> some Gesture {
        DragGesture(minimumDistance: 2)
            .onChanged { g in
                guard !allowed else { return }
                dx = min(room, max(0, g.translation.width))
            }
            .onEnded { g in
                guard !allowed else { return }
                if swipeAllows(Double(g.translation.width), track: Double(room)) {
                    allow()
                } else {
                    withAnimation(Motion.arrival(reduce: Motion.isReduced)) { dx = 0 }
                }
            }
    }

    private func allow() {
        guard !allowed else { return }
        withAnimation(.calm(.smooth(duration: 0.25))) { allowed = true }
        onAllow()
    }
}

/// A quiet word that does something (Deny, Reply instead), under a swipe: grey, the size of the words around it, a full target.
struct QuietAction: View {
    let label: String
    var disabled = false
    let action: () -> Void
    @Environment(\.theme) private var theme

    var body: some View {
        Button(action: action) {
            Text(label)
                .font(.lantern(.callout).weight(.semibold))
                .foregroundStyle(theme.ink2)
                .padding(.horizontal, 10)
                .frame(minHeight: 40)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(disabled)
        .opacity(disabled ? 0.35 : 1)
    }
}
