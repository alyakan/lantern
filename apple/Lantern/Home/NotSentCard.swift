import LanternProtocol
import LanternStore
import LanternView
import SwiftUI
import UIKit

/// A message that waited for the Mac and couldn't go: Lantern restarted and its chat couldn't be found again (it was closed, or
/// hadn't answered anything yet, so it had no conversation to be found by). It isn't sent to whatever has its old name: it waits
/// here, kept on the phone, until the user sends it to a chat they pick, copies it, or lets it go.
struct NotSentCard: View {
    let held: Held
    let chats: [RemoteChat]
    let now: Int
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @State private var open = false
    @State private var copied = false

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 6) {
                Image(systemName: "exclamationmark.bubble.fill")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(theme.del)
                Text(notSentKicker(held))
                    .font(.lantern(.caption).weight(.bold))
                    .textCase(.uppercase)
                    .tracking(0.5)
                    .foregroundStyle(theme.ink2)
                Spacer(minLength: 4)
                Text(ago(held.at, now: now))
                    .font(.lantern(.caption))
                    .foregroundStyle(theme.muted)
            }

            Text(held.why ?? notSentWhy(held, photosKept: model.sync.photosKept(held.clientId)))
                .font(.lantern(.footnote))
                .foregroundStyle(theme.muted)
                .fixedSize(horizontal: false, vertical: true)

            Button {
                withAnimation(.calm(.smooth(duration: 0.3))) { open.toggle() }
            } label: {
                Text(held.text)
                    .font(.lantern(.callout))
                    .foregroundStyle(theme.ink2)
                    .lineLimit(open ? nil : 4)
                    .multilineTextAlignment(.leading)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(12)
                    .background(theme.ground, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            }
            .buttonStyle(.plain)
            .accessibilityHint(open ? "Shows less of the message" : "Shows all of the message")

            HStack(spacing: 10) {
                Button { model.sync.dismissNotSent(held.clientId) } label: {
                    Text("Dismiss").lineLimit(1)
                }
                .buttonStyle(.glass)
                Button {
                    UIPasteboard.general.string = held.text
                    copied = true
                } label: {
                    Text(copied ? "Copied" : "Copy").lineLimit(1)
                }
                .buttonStyle(.glass)
                sendTo
            }
            .font(.lantern(.callout).weight(.semibold))
            .controlSize(.large)
        }
        .padding(14)
        .background(theme.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(theme.line, lineWidth: 1))
    }

    /// Send to…: the chats it could be for (its project's, when that is known), the latest first.
    private var sendTo: some View {
        let choices = notSentChoices(held, chats: chats)
        return Menu {
            if choices.isEmpty {
                Text(held.projectKnown && held.project != nil ? "No chats in \(held.project ?? "") on your Mac." : "No chats on your Mac.")
            }
            ForEach(choices, id: \.slot) { chat in
                Button(trimmed(chat.title) ?? "A chat") {
                    Task { await model.sync.sendNotSent(held.clientId, to: chat.slot) }
                }
            }
        } label: {
            Text("Send to…")
                .lineLimit(1)
                .foregroundStyle(theme.onAccent)
                .frame(maxWidth: .infinity)
        }
        .buttonStyle(.glassProminent)
        .tint(theme.accent)
    }
}

/// The card's kicker: the project the message was written in, when known.
func notSentKicker(_ held: Held) -> String {
    (held.projectKnown ? trimmed(held.project) : nil).map { "For \($0)" } ?? "Waited for your Mac"
}

/// Why a message is in Not sent.
func notSentWhy(_ held: Held, photosKept: Bool) -> String {
    var why = "Your Mac restarted while this waited, and its chat couldn't be found again. Pick the chat it's for."
    if held.images > 0, !photosKept { why += held.images == 1 ? " Its photo wasn't kept." : " Its \(held.images) photos weren't kept." }
    return why
}

private func trimmed(_ s: String?) -> String? {
    guard let t = s?.trimmingCharacters(in: .whitespacesAndNewlines), !t.isEmpty else { return nil }
    return t
}

/// The chats a message in Not sent can go to: those in its project when that is known, else all; the latest first.
func notSentChoices(_ held: Held, chats: [RemoteChat]) -> [RemoteChat] {
    let mine = held.projectKnown && held.project != nil ? chats.filter { $0.project == held.project } : chats
    return mine.filter { $0.status != .ended }.sorted { $0.activeAt > $1.activeAt }
}
