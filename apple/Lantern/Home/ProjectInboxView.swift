import LanternStore
import LanternView
import SwiftUI

/// A project's chats as an inbox: the project's name large, then its chats as a mail app lists messages (pinned first, then
/// what needs you, what works, and the rest by time). A swipe pins a chat, marks it unread or closes it.
struct ProjectInboxView: View {
    let project: String
    @Binding var open: String?
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    #if DEBUG
        @State private var closing: Closing? = Fixture.requested == .teamclose ? Fixture.closingTeam : nil
    #else
        @State private var closing: Closing?
    #endif
    @State private var deciding: DecideRequest?

    var body: some View {
        TimelineView(.periodic(from: .now, by: 30)) { context in
            list(now: Int(context.date.timeIntervalSince1970 * 1000))
        }
        .decideSheet($deciding)
        .sheet(item: $closing) { c in
            CloseChatSheet(closing: c) { if open == c.slot { open = nil } }.themed().environment(model)
        }
    }

    private func list(now: Int) -> some View {
        let s = model.sync.state
        let mine = rows(s.chats.filter { ($0.project ?? "") == project }, now: now, seen: model.seen.marks, workingSince: s.workingSince, pins: model.pins.slots)
        let starts = s.starts.filter { $0.projectName == project }
        let hero = heroOf(cards(s.waiting, chats: s.chats), in: project)
        return List(selection: $open) {
            // The project's own card: the oldest thing waiting in it, or, when nothing does, what works in it and what finished last.
            if let hero {
                NeedsYouHero(hero: hero) { queue in
                    deciding = DecideRequest(slot: hero.slot, requestId: hero.requestId, queue: queue)
                }
                .id(hero.requestId)
                .transition(.opacity.combined(with: .scale(scale: 0.97)))
                .listRowSeparator(.hidden)
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets(top: 4, leading: 16, bottom: 8, trailing: 16))
                .selectionDisabled()
            } else if !mine.isEmpty {
                CalmCard(calm: calmOf(mine, in: project), now: now) { slot in open = slot }
                    .transition(.opacity.combined(with: .scale(scale: 0.97)))
                    .listRowSeparator(.hidden)
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets(top: 4, leading: 16, bottom: 8, trailing: 16))
                    .selectionDisabled()
            }
            ForEach(starts, id: \.id) { start in
                StartRow(start: start, color: mine.lazy.compactMap(\.projectColor).first)
                    .tag(startTag(start.id))
                    .listRowBackground(open == startTag(start.id) ? theme.raised : theme.ground)
                    .listRowSeparator(.hidden)
            }
            ForEach(mine) { row in
                actions(InboxRow(row: row, now: now), row)
            }
        }
        .listStyle(.plain)
        // The project's name large above its chats, as a mail app names a mailbox.
        .navigationTitle(project.isEmpty ? "No project" : project)
        .toolbarTitleDisplayMode(.large)
        .scrollContentBackground(.hidden)
        .background(theme.ground)
        .overlay {
            if mine.isEmpty, starts.isEmpty {
                ContentUnavailableView("No chats here", systemImage: "bubble.left.and.bubble.right",
                                       description: Text("Chats in \(project.isEmpty ? "no project" : project) show up here."))
            }
        }
        .animation(.smooth(duration: 0.3), value: mine.map(\.slot))
        .animation(.smooth(duration: 0.3), value: starts.map(\.id))
        .animation(.smooth(duration: 0.35), value: hero?.requestId)
    }

    private func actions(_ content: some View, _ row: Row) -> some View {
        content
            .tag(row.slot)
            .listRowBackground(open == row.slot ? theme.raised : theme.ground)
            .listRowSeparator(.hidden)
            // No lines between chats: a little less air holds them together.
            .listRowInsets(EdgeInsets(top: 4, leading: 16, bottom: 4, trailing: 16))
            .swipeActions(edge: .leading, allowsFullSwipe: true) {
                Button {
                    model.pins.set(row.slot, pinned: !row.pinned)
                } label: {
                    Label(row.pinned ? "Unpin" : "Pin", systemImage: row.pinned ? "pin.slash.fill" : "pin.fill")
                }
                .tint(theme.accentInk)
            }
            .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                if row.status == .idle, !row.unread {
                    Button {
                        model.seen.markUnread(row.slot)
                    } label: {
                        Label("Unread", systemImage: "circlebadge.fill")
                    }
                    .tint(theme.done)
                }
                if mayClose(row) {
                    Button { closing = closingOf(row) } label: {
                        Label("Close", systemImage: "xmark")
                    }
                    .tint(theme.del)
                }
            }
            .contextMenu {
                Button(row.pinned ? "Unpin" : "Pin", systemImage: row.pinned ? "pin.slash" : "pin") { model.pins.set(row.slot, pinned: !row.pinned) }
                if row.status == .idle, !row.unread {
                    Button("Mark as unread", systemImage: "circlebadge") { model.seen.markUnread(row.slot) }
                }
                if mayClose(row) {
                    Button(row.teamKind == .agent ? "Close thread…" : row.teamKind == .lead ? "Close chat and threads…" : "Close chat…", systemImage: "xmark", role: .destructive) {
                        closing = closingOf(row)
                    }
                }
            }
    }

    /// Whether this Mac can close the chat from here: one in threads only once it can say what that would throw away.
    private func mayClose(_ row: Row) -> Bool {
        #if DEBUG
            if Fixture.requested != nil { return true }
        #endif
        return model.sync.has("close") && (row.teamKind == nil || model.sync.has("teamclose"))
    }

    private func closingOf(_ row: Row) -> Closing {
        Closing(slot: row.slot, title: row.title, team: row.teamKind, busy: row.status == .working || row.status == .needsYou)
    }
}

/// What an iPad shows beside the projects before one is picked.
struct NoProjectView: View {
    @Environment(\.theme) private var theme

    var body: some View {
        VStack(spacing: 10) {
            Image(systemName: "folder")
                .font(.system(size: 40, weight: .light))
                .foregroundStyle(theme.faint)
            Text("Pick a project")
                .font(.lantern(.heading))
                .foregroundStyle(theme.ink)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(theme.ground)
    }
}
