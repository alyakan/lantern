import LanternSync
import LanternView
import SwiftUI

/// What a command's card can do.
struct ShellActions {
    var stop: (String) -> Void = { _ in }
    /// Answers what it asks (a line typed in reply, sent with Return).
    var input: (_ id: String, _ text: String) -> Void = { _, _ in }
    /// Puts what it printed in the message box, for Claude to read once it is sent.
    var tell: (String) -> Void = { _ in }
}

/// A command run from this phone's terminal: the command, the end of what it printed (cleaned as a terminal shows it), and how it
/// stands. While it runs it can be stopped and answered (hidden when it reads a password); once it ends, Tell Claude puts it in
/// the box. The whole output opens on a tap.
struct ShellCard: View {
    let item: ShellItem
    let actions: ShellActions
    @Environment(\.theme) private var theme
    @State private var reply = ""
    @State private var whole = false

    var body: some View {
        let clean = cleanOutput(item.output)
        let shown = lastLines(clean, shellShownLines)
        let end = endLine(item.status, item.code)
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text("$").foregroundStyle(theme.accentInk)
                Text(item.command).foregroundStyle(theme.ink).lineLimit(3)
                Spacer(minLength: 4)
                status(end)
            }
            .font(.lantern(.mono).weight(.semibold))

            if !shown.text.isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    if shown.hidden > 0 {
                        Button("\(shown.hidden) earlier line\(shown.hidden == 1 ? "" : "s")") { whole = true }
                            .font(.lantern(.caption).weight(.semibold))
                            .foregroundStyle(theme.muted)
                    }
                    Text(shown.text)
                        .font(.lantern(.mono))
                        .foregroundStyle(theme.ink2)
                        .textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }

            if item.status == .running {
                HStack(spacing: 8) {
                    Group {
                        if item.secret {
                            SecureField("Password", text: $reply)
                        } else {
                            TextField("Answer it", text: $reply)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled()
                        }
                    }
                    .font(.lantern(.mono))
                    .submitLabel(.send)
                    .onSubmit(sendReply)
                    .padding(.horizontal, 12)
                    .frame(height: 36)
                    .background(theme.surface, in: Capsule())
                    Button("Stop") { actions.stop(item.id) }
                        .font(.lantern(.callout).weight(.semibold))
                        .foregroundStyle(theme.del)
                }
            } else {
                HStack(spacing: 18) {
                    Button("Tell Claude", systemImage: "text.bubble") { actions.tell(tellClaude(item.command, item.output, item.status, item.code)) }
                    if !clean.isEmpty {
                        Button("Whole output", systemImage: "text.alignleft") { whole = true }
                    }
                }
                .labelStyle(.titleAndIcon)
                .font(.lantern(.footnote).weight(.semibold))
                .foregroundStyle(theme.accentInk)
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(theme.codeBackground, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .sheet(isPresented: $whole) {
            OutputSheet(command: item.command, text: clean).themed()
        }
    }

    @ViewBuilder
    private func status(_ end: String) -> some View {
        switch item.status {
        case .running:
            ProgressView().controlSize(.mini).tint(theme.working)
        case .stopped:
            Text(end).font(.lantern(.caption)).foregroundStyle(theme.muted)
        default:
            if item.code == 0 {
                Image(systemName: "checkmark.circle.fill").foregroundStyle(theme.done).accessibilityLabel("Done")
            } else if !end.isEmpty {
                Text(end).font(.lantern(.caption).weight(.semibold)).foregroundStyle(theme.del)
            }
        }
    }

    private func sendReply() {
        // A blank reply is a Return: a prompt that waits for Enter gets it.
        actions.input(item.id, reply + "\n")
        reply = ""
    }
}

/// What a command printed, all of it the phone kept.
private struct OutputSheet: View {
    let command: String
    let text: String
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView([.vertical, .horizontal]) {
                Text(text)
                    .font(.lantern(.mono))
                    .foregroundStyle(theme.ink)
                    .textSelection(.enabled)
                    .fixedSize()
                    .padding(16)
            }
            .defaultScrollAnchor(.bottomLeading)
            .background(theme.ground)
            .navigationTitle(command)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                }
            }
        }
    }
}

/// A command shown back before it runs on the Mac: what will run, and a swipe to run it. Nothing runs without the swipe.
struct RunCommandSheet: View {
    let command: String
    let run: () -> Void
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 6) {
                Text("RUN ON YOUR MAC")
                    .font(.lantern(.caption).weight(.bold))
                    .tracking(0.6)
                    .foregroundStyle(theme.accentInk)
                Text("In this chat's folder, as you.")
                    .font(.lantern(.callout))
                    .foregroundStyle(theme.muted)
            }
            ScrollView { CommandWell(text: command, command: true, lines: nil) }
                .frame(maxHeight: 220)
                .fixedSize(horizontal: false, vertical: true)
            SwipeToAllow(label: "Swipe to run", doneLabel: "Running") {
                run()
                Task {
                    try? await Task.sleep(for: .milliseconds(450))
                    dismiss()
                }
            }
            QuietAction(label: "Cancel", disabled: false) { dismiss() }
                .frame(maxWidth: .infinity)
        }
        .padding(20)
        .padding(.top, 8)
        .frame(maxHeight: .infinity, alignment: .top)
        .presentationDetents([.height(340), .large])
        .presentationDragIndicator(.visible)
        .presentationBackground(theme.ground)
    }
}
