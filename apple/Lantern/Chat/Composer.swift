import SwiftUI

/// The message box at the foot of a chat: the words, and Send (saffron, once there is something to send) or Stop while Claude
/// works and nothing is typed.
struct Composer: View {
    @Binding var text: String
    let working: Bool
    /// In place of the chat's own words ("Sends once your chat starts").
    var placeholder: String?
    let send: () -> Void
    let stop: () -> Void
    @Environment(\.theme) private var theme
    @FocusState private var focused: Bool

    private var ready: Bool { !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    var body: some View {
        HStack(alignment: .bottom, spacing: 8) {
            TextField(placeholder ?? (working ? "Add to what Claude is doing" : "Reply to Claude"), text: $text, axis: .vertical)
                .font(.lantern(.body))
                .lineLimit(1 ... 8)
                .focused($focused)
                .padding(.leading, 16)
                .padding(.vertical, 11)
                .submitLabel(.return)
            Group {
                if ready || !working {
                    Button(action: send) {
                        Image(systemName: "arrow.up")
                            .font(.system(size: 16, weight: .bold))
                            .foregroundStyle(ready ? theme.onAccent : theme.faint)
                            .frame(width: 34, height: 34)
                            .background(ready ? theme.accent : theme.raised, in: Circle())
                    }
                    .disabled(!ready)
                    .accessibilityLabel(working ? "Send after this turn" : "Send")
                    .transition(.scale(scale: 0.6).combined(with: .opacity))
                } else {
                    Button(action: stop) {
                        Image(systemName: "stop.fill")
                            .font(.system(size: 13, weight: .bold))
                            .foregroundStyle(theme.ink)
                            .frame(width: 34, height: 34)
                            .background(theme.raised, in: Circle())
                    }
                    .accessibilityLabel("Stop")
                    .transition(.scale(scale: 0.6).combined(with: .opacity))
                }
            }
            .padding(.trailing, 6)
            .padding(.bottom, 5)
            .sensoryFeedback(.impact(weight: .light), trigger: ready)
        }
        .glassEffect(.regular, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
        .animation(.snappy(duration: 0.22), value: ready)
        .animation(.snappy(duration: 0.22), value: working)
        .padding(.horizontal, 12)
        .padding(.bottom, 8)
    }
}
