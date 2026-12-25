import LanternProtocol
import LanternStore
import LanternView
import SwiftUI

/// What is being closed, for the close question.
struct Closing: Identifiable {
    var id: String { slot }
    let slot: String
    let title: String
    let team: TeamKind?
    /// The agent is working or waiting: a chat that isn't in threads can't be closed until it stops.
    let busy: Bool
}

/// Closing a chat, asked first: it closes on the Mac too, as closing it in the window's sidebar does. A chat in threads is closed
/// as the sidebar closes it: the Mac is asked what that would throw away (a thread's uncommitted files and unmerged commits; for
/// the chat that started them, all its threads'), the question says so, and yes agrees to lose exactly that. The Mac measures
/// again and refuses more.
struct CloseChatSheet: View {
    let closing: Closing
    var onClosed: () -> Void = {}
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss
    @State private var check: RemoteCloseCheck?
    @State private var problem: String?
    @State private var working = false
    @State private var height: CGFloat = 260

    private var question: TeamCloseQuestion? {
        guard let team = closing.team, let check else { return nil }
        return teamCloseQuestion(team, title: closing.title, check: check)
    }

    /// Why it can't be closed now, in place of the question.
    private var why: String? {
        closing.team == nil && closing.busy ? "The agent is busy in this chat. Stop it first, then close it." : nil
    }

    private var heading: String {
        question?.heading ?? (closing.team == .agent ? "Close this thread?" : closing.team == .lead ? "Close the chat and its threads?" : "Close this chat?")
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(heading)
                .font(.lantern(.heading))
                .foregroundStyle(theme.ink)
                .accessibilityAddTraits(.isHeader)
            if let why {
                Text(why).font(.lantern(.body)).foregroundStyle(theme.ink2)
            } else if closing.team != nil, check == nil {
                if problem == nil {
                    ProgressView()
                        .tint(theme.muted)
                        .padding(.vertical, 6)
                        .accessibilityLabel("Checking what closing it would lose")
                }
            } else {
                Text(question?.body ?? "“\(closing.title)” closes on your Mac too. Its conversation stays in History there.")
                    .font(.lantern(.body))
                    .foregroundStyle(theme.ink2)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let lost = question?.lost {
                Text(lost)
                    .font(.lantern(.body).weight(.semibold))
                    .foregroundStyle(theme.del)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let problem {
                Text(problem).font(.lantern(.footnote)).foregroundStyle(theme.del)
            }
            VStack(spacing: 8) {
                if why == nil, closing.team == nil || check != nil {
                    Button(role: .destructive) { close() } label: {
                        Text(working ? "Closing…" : question?.yes ?? "Close chat")
                            .font(.lantern(.body).weight(.semibold))
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 6)
                    }
                    .buttonStyle(.glassProminent)
                    .tint(theme.del)
                    .disabled(working)
                }
                Button { dismiss() } label: {
                    Text(why == nil ? "Keep it" : "OK")
                        .font(.lantern(.body).weight(.semibold))
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 6)
                }
                .buttonStyle(.glass)
                .disabled(working)
            }
            .padding(.top, 8)
        }
        .padding(.horizontal, 24)
        .padding(.top, 28)
        .padding(.bottom, 12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
        .presentationDetents([.height(height)])
        .animation(.calm(.smooth(duration: 0.25)), value: check)
        .task { await load() }
    }

    private func load() async {
        guard closing.team != nil, why == nil else { return }
        #if DEBUG
            if Fixture.requested != nil {
                check = Fixture.closeCheck
                return
            }
        #endif
        do { check = try await model.sync.closeCheck(closing.slot) } catch { problem = error.localizedDescription }
    }

    private func close() {
        working = true
        problem = nil
        Task {
            do {
                try await model.sync.close(closing.slot, agreed: check.map(agreedOf))
                dismiss()
                onClosed()
            } catch {
                problem = error.localizedDescription
                working = false
            }
        }
    }
}
