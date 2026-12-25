import LanternProtocol
import LanternStore
import LanternSync
import LanternView
import SwiftUI

/// The inbox in a chat's bar: a tray with how many other chats need you on it. A tap opens the half sheet that lists them.
struct InboxButton: View {
    let slot: String
    /// Opens another chat in this one's place.
    let switchTo: (String) -> Void
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    #if DEBUG
        @State private var open = Fixture.at == "inbox" || Fixture.at == "paused-inbox"
    #else
        @State private var open = false
    #endif

    var body: some View {
        let count = model.inboxCount(except: slot)
        Button { open = true } label: {
            // Saffron and full when another chat needs you; a plain tray otherwise. A round button like Back, so the title keeps
            // its room (how many is in its label and on the sheet).
            Image(systemName: count > 0 ? "tray.full.fill" : "tray")
                .foregroundStyle(count > 0 ? theme.accentInk : theme.ink)
        }
        .accessibilityLabel(count == 0 ? "Inbox" : "Inbox, \(count) need\(count == 1 ? "s" : "") you")
        .accessibilityHint("Lists the other chats that need you or are working")
        .sheet(isPresented: $open) {
            InboxSheet(slot: slot) { picked in
                open = false
                switchTo(picked)
            }
            .themed()
            .environment(model)
            .presentationDetents([.medium, .large])
        }
    }

}

extension AppModel {
    /// How many other chats need you, as the inbox's badge says it.
    func inboxCount(except slot: String) -> Int {
        let s = sync.state
        return inboxOf(s.chats.filter { s.single == nil || $0.project == s.single?.name }, waiting: s.waiting,
                       now: Int(Date().timeIntervalSince1970 * 1000), workingSince: s.workingSince, open: slot).count
    }
}

/// The other chats that need you (what each asks), then those at work (what each is doing, and how long): a tap opens one in
/// this chat's place.
struct InboxSheet: View {
    let slot: String
    let pick: (String) -> Void
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss
    /// A Continue the Mac refused or didn't hear, by chat: said under its row, as the chat's own bar says it.
    @State private var problems: [String: String] = [:]
    /// The chats whose Continue is on its way.
    @State private var going: Set<String> = []

    var body: some View {
        NavigationStack {
            TimelineView(.periodic(from: .now, by: 30)) { context in
                list(now: Int(context.date.timeIntervalSince1970 * 1000))
            }
            .navigationTitle("Inbox")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                }
            }
            .tint(theme.ink)
        }
    }

    @ViewBuilder
    private func list(now: Int) -> some View {
        let s = model.sync.state
        let inbox = inboxOf(s.chats.filter { s.single == nil || $0.project == s.single?.name }, waiting: s.waiting, now: now,
                            workingSince: s.workingSince, open: slot)
        if inbox.isEmpty {
            ContentUnavailableView("Nothing else going on", systemImage: "tray",
                                   description: Text("Chats that need you or are working show here."))
        } else {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    if !inbox.needsYou.isEmpty { group("Needs you", inbox.needsYou, needs: true) }
                    if !inbox.working.isEmpty { group("Working", inbox.working, needs: false) }
                }
                .padding(.horizontal, 16)
                .padding(.top, 4)
                .padding(.bottom, 24)
            }
            .animation(.calm(.smooth(duration: 0.3)), value: inbox)
        }
    }

    private func group(_ label: String, _ entries: [InboxEntry], needs: Bool) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Eyebrow(label)
            VStack(spacing: 0) {
                ForEach(Array(entries.enumerated()), id: \.element.id) { n, e in
                    if n > 0 { Rectangle().fill(theme.line).frame(height: 0.5).padding(.leading, 64) }
                    row(e, needs: needs)
                }
            }
            .sheetCard()
        }
    }

    private func row(_ e: InboxEntry, needs: Bool) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 0) {
                open(e, needs: needs)
                // Paused after its cap of automatic turns: Continue from here sends its threads' notes without opening it.
                if e.paused {
                    Button("Continue") { continueTurns(e.slot) }
                        .font(.lantern(.callout).weight(.semibold))
                        .buttonStyle(.bordered)
                        .tint(theme.accent)
                        .disabled(going.contains(e.slot))
                        .padding(.trailing, 12)
                        .accessibilityLabel("Continue \(e.title)")
                }
            }
            if let problem = problems[e.slot] {
                Text(problem)
                    .font(.lantern(.footnote))
                    .foregroundStyle(theme.del)
                    .padding(.leading, 64)
                    .padding(.trailing, 12)
                    .padding(.bottom, 10)
            }
        }
    }

    private func continueTurns(_ slot: String) {
        going.insert(slot)
        problems[slot] = nil
        Task {
            do { try await model.sync.continueAutoTurns(slot) } catch { problems[slot] = continueProblem(error) }
            going.remove(slot)
        }
    }

    private func open(_ e: InboxEntry, needs: Bool) -> some View {
        Button { pick(e.slot) } label: {
            HStack(spacing: 12) {
                ProjectTile(initial: (e.project.isEmpty ? e.title : e.project).first.map { String($0).uppercased() } ?? "?", color: e.projectColor, size: 38)
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        Text(e.title)
                            .font(.lantern(.body).weight(.semibold))
                            .foregroundStyle(theme.ink)
                            .lineLimit(1)
                        Spacer(minLength: 4)
                        if let when = e.when {
                            Text(when).font(.lantern(.caption).monospacedDigit()).foregroundStyle(theme.faint)
                        }
                    }
                    HStack(spacing: 6) {
                        if needs {
                            Circle().fill(theme.accent).frame(width: 7, height: 7)
                        } else {
                            WorkingDot(color: theme.working)
                        }
                        Text([e.project, e.line].filter { !$0.isEmpty }.joined(separator: " · "))
                            .font(.lantern(.callout))
                            .foregroundStyle(theme.ink2)
                            .lineLimit(1)
                    }
                }
                Image(systemName: "chevron.right")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(theme.faint)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
            .frame(minHeight: 60)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens this chat")
    }
}
