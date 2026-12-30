import LanternStore
import LanternSync
import LanternView
import SwiftUI

/// A chat this phone asked the Mac to start, open at once: the first message (sending), a word that the Mac is starting it, and the
/// chat's own message box. It becomes the chat itself when the Mac has made it: what was sent from here meanwhile goes after the
/// first message, and what was typed and not sent stays in the box. If the Mac couldn't make it, the message says why, with Try
/// again (the same start, so never a second chat); Edit message goes back to New chat with it, and Discard lets it go.
struct StartingChatView: View {
    let id: String
    let edit: (NewChatDraft) -> Void
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @Environment(\.underWork) private var underWork
    @State private var draft = ""
    /// Long pastes taken out of the box and held above it, not sent yet.
    @State private var held: [String] = []

    var body: some View {
        if let start = model.sync.state.starts.first(where: { $0.id == id }) {
            page(start)
        } else {
            NoChatView()
        }
    }

    private func page(_ start: ChatStart) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                // As the chat itself will have it, so the message stays where it is when the chat takes over.
                DayRow(label: dayLabel(start.at, now: Int(Date().timeIntervalSince1970 * 1000)), at: start.at)
                UserBubble(item: first(start), now: 0) { _ in model.sync.retryStart(id) }
                ForEach(Array(start.queued.enumerated()), id: \.offset) { i, text in
                    UserBubble(item: queued(start, i, text), now: 0) { _ in }
                }
                if start.problem != nil {
                    HStack(spacing: 18) {
                        Spacer()
                        QuietAction(label: "Discard", disabled: false) { model.sync.dropStart(id) }
                            .accessibilityHint("Lets this message go")
                        QuietAction(label: "Edit message", disabled: false) { editIt(start) }
                            .accessibilityHint("Opens New chat with this message")
                    }
                } else {
                    HStack(spacing: 8) {
                        WorkingDot(color: theme.working)
                        Text(startHow(start)).font(.lantern(.callout)).foregroundStyle(theme.ink2)
                    }
                    .padding(.top, 4)
                    .accessibilityElement(children: .combine)
                    .accessibilityLabel("Starting the chat on your Mac")
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
            .animation(.calm(.smooth(duration: 0.3)), value: start)
        }
        .background(theme.ground)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if !underWork {
                ToolbarItem(placement: .principal) {
                    VStack(spacing: 0) {
                        Text("New chat").font(.lantern(.body).weight(.semibold)).foregroundStyle(theme.ink)
                        Text("\(start.projectName) · \(start.problem != nil ? "didn't start" : "starting")")
                            .font(.lantern(.caption))
                            .foregroundStyle(theme.muted)
                    }
                    .accessibilityElement(children: .combine)
                    .accessibilityAddTraits(.isHeader)
                }
            }
        }
        // The chat's own box, there from the start: what is typed is kept for the chat (under this start until the Mac has it).
        .safeAreaInset(edge: .bottom, spacing: 0) {
            Composer(text: $draft, working: false, placeholder: "Sends once your chat starts", canRun: false, held: $held, send: { _ in queue() }, stop: {})
        }
        .onAppear {
            draft = model.drafts.load(id)
            held = model.drafts.held(id)
        }
        .onChange(of: draft) { _, now in model.drafts.save(id, now) }
        .onChange(of: held) { _, now in model.drafts.setHeld(id, now) }
    }

    private func first(_ start: ChatStart) -> UserItem {
        var item = UserItem(id: "start-\(start.id)", text: start.text, at: start.at, sentBy: nil)
        if let problem = start.problem { item.failed = problem } else { item.sending = true }
        item.images = start.thumbs.count
        item.thumbs = start.thumbs
        return item
    }

    private func queued(_ start: ChatStart, _ i: Int, _ text: String) -> UserItem {
        var item = UserItem(id: "start-\(start.id)-\(i)", text: text, at: nil, sentBy: nil)
        item.sending = true
        return item
    }

    private func queue() {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        model.sync.queueStart(id, text)
        draft = ""
    }

    /// Back to New chat with its words, and what was sent after them; the start is let go, and its page with it.
    private func editIt(_ start: ChatStart) {
        let text = model.sync.startText(id) ?? start.text
        model.sync.dropStart(id)
        model.drafts.save(id, "")
        model.drafts.setHeld(id, [])
        edit(NewChatDraft(text: text, project: start.project))
    }
}

/// A chat asked for from this phone that the Mac hasn't listed yet: its first words, its project, and how it goes.
struct StartRow: View {
    let start: ChatStart
    let color: String?
    @Environment(\.theme) private var theme

    var body: some View {
        let failed = start.problem != nil
        HStack(alignment: .center, spacing: 12) {
            ProjectTile(initial: start.projectName.first.map { String($0).uppercased() } ?? "?", color: color, size: 42)
            VStack(alignment: .leading, spacing: 3) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(startTitle(start))
                        .font(.lantern(.body).weight(.semibold))
                        .foregroundStyle(theme.ink)
                        .lineLimit(1)
                    Spacer(minLength: 4)
                    if failed {
                        Text("Not sent").font(.lantern(.footnote).weight(.semibold)).foregroundStyle(theme.del)
                    }
                }
                HStack(alignment: .center, spacing: 8) {
                    Text("\(start.projectName) · \(startHow(start))")
                        .font(.lantern(.callout))
                        .foregroundStyle(failed ? theme.del : theme.muted)
                        .lineLimit(1)
                    Spacer(minLength: 4)
                    if !failed { WorkingDot(color: theme.working) }
                }
            }
        }
        .padding(.vertical, 6)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}
