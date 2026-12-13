import LanternView
import SwiftUI

/// The message box at the foot of a chat: the words, and Send (saffron, once there is something to send) or Stop while Claude
/// works and nothing is typed.
struct Composer: View {
    @Binding var text: String
    let working: Bool
    /// In place of the chat's own words ("Sends once your chat starts").
    var placeholder: String?
    /// Whether a "!" first makes it a terminal (not before the chat is there).
    var canRun = true
    let send: () -> Void
    let stop: () -> Void
    @Environment(\.theme) private var theme
    @FocusState private var focused: Bool

    private var terminal: Bool { isTerminal(text, canRun: canRun) }
    private var ready: Bool { !(terminal ? commandOf(text) : text).trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            // A "!" first makes the box a terminal, as on the Mac: what is typed runs in the chat's folder, after a swipe.
            if terminal {
                Label("Terminal: runs in this chat's folder on your Mac", systemImage: "terminal")
                    .font(.lantern(.caption).weight(.semibold))
                    .foregroundStyle(theme.accentInk)
                    .padding(.horizontal, 16)
                    .padding(.top, 10)
                    .transition(.opacity.combined(with: .move(edge: .bottom)))
            }
            field
        }
        .glassEffect(.regular, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).strokeBorder(terminal ? theme.accent.opacity(0.6) : .clear, lineWidth: 1.5))
        .animation(.snappy(duration: 0.22), value: ready)
        .animation(.snappy(duration: 0.22), value: working)
        .animation(.smooth(duration: 0.25), value: terminal)
        .padding(.horizontal, 12)
        .padding(.bottom, 8)
    }

    private var field: some View {
        HStack(alignment: .bottom, spacing: 8) {
            TextField(placeholder ?? (working ? "Add to what Claude is doing" : "Reply to Claude"), text: $text, axis: .vertical)
                .font(terminal ? .lantern(.mono) : .lantern(.body))
                .textInputAutocapitalization(terminal ? .never : .sentences)
                .autocorrectionDisabled(terminal)
                .lineLimit(1 ... 8)
                .focused($focused)
                .padding(.leading, 16)
                .padding(.vertical, 11)
                .submitLabel(.return)
            Group {
                if ready || !working || terminal {
                    Button(action: send) {
                        Image(systemName: terminal ? "return" : "arrow.up")
                            .font(.system(size: 16, weight: .bold))
                            .foregroundStyle(ready ? theme.onAccent : theme.faint)
                            .frame(width: 34, height: 34)
                            .background(ready ? theme.accent : theme.raised, in: Circle())
                    }
                    .disabled(!ready)
                    // An iPad's keyboard sends as the Mac does.
                    .keyboardShortcut(.return, modifiers: .command)
                    .accessibilityLabel(terminal ? "Run" : working ? "Send after this turn" : "Send")
                    .transition(.scale(scale: 0.6).combined(with: .opacity))
                } else {
                    Button(action: stop) {
                        Image(systemName: "stop.fill")
                            .font(.system(size: 13, weight: .bold))
                            .foregroundStyle(theme.ink)
                            .frame(width: 34, height: 34)
                            .background(theme.raised, in: Circle())
                    }
                    .keyboardShortcut(".", modifiers: .command)
                    .accessibilityLabel("Stop")
                    .transition(.scale(scale: 0.6).combined(with: .opacity))
                }
            }
            .padding(.trailing, 6)
            .padding(.bottom, 5)
            .sensoryFeedback(.impact(weight: .light), trigger: ready)
        }
    }
}
