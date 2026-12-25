import LanternStore
import LanternView
import SwiftUI

/// A project's chats as an inbox: the project's name large, then its chats as a mail app lists messages (pinned first, then
/// what needs you, what works, and the rest by time). A swipe pins a chat, marks it unread or closes it.
struct ProjectInboxView: View {
    let project: String
    @Binding var open: String?
    /// The columns stand side by side (an iPad), so the open chat is on screen beside this page.
    var sideBySide = false
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    #if DEBUG
        @State private var closing: Closing? = Fixture.requested == .teamclose ? Fixture.closingTeam : nil
    #else
        @State private var closing: Closing?
    #endif
    /// The card just swiped to allow, kept while its check plays though the Mac has stopped listing the ask.
    @State private var hold = HeroHold()
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var deciding: DecideRequest?
    /// "Start a coordinator" asks first: the project's open chats move under it.
    @State private var confirmingCoordinator = false
    @State private var startingCoordinator = false
    @State private var coordinatorProblem: String?

    var body: some View {
        TimelineView(.periodic(from: .now, by: 30)) { context in
            list(now: Int(context.date.timeIntervalSince1970 * 1000))
        }
        .decideSheet($deciding)
        .confirmationDialog("Start a coordinator for \(project)?", isPresented: $confirmingCoordinator, titleVisibility: .visible) {
            Button("Start a coordinator") { startCoordinator() }
        } message: {
            Text("One chat hands each piece of work to a thread and answers quick questions itself. This project's open chats move under it as threads.")
        }
        .alert("Couldn't start a coordinator", isPresented: Binding(get: { coordinatorProblem != nil }, set: { if !$0 { coordinatorProblem = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(coordinatorProblem ?? "")
        }
        .sheet(item: $closing) { c in
            CloseChatSheet(closing: c) { if open == c.slot { open = nil } }.themed().environment(model)
        }
    }

    private func list(now: Int) -> some View {
        let s = model.sync.state
        // The project's coordinator stands first, above what is pinned.
        let mine = coordinatorFirst(rows(s.chats.filter { ($0.project ?? "") == project }, now: now, seen: model.seen.marks, workingSince: s.workingSince, pins: model.pins.slots))
        let offerCoordinator = mayStartCoordinator && !project.isEmpty && !mine.isEmpty && !hasCoordinator(s.chats, project: project)
        let starts = s.starts.filter { $0.projectName == project }
        // On the iPad the open chat stands beside this page and docks its asks in its box: the card skips those.
        let waits = cards(s.waiting, chats: s.chats)
        let skip = sideBySide ? askedIn(open, waiting: s.waiting, chats: s.chats) : []
        let hero = hold.shown(heroOf(waits, in: project, skipping: skip))
        let elsewhere = waits.contains { skip.contains($0.waiting.requestId) }
        return List(selection: $open) {
            // The project's own card: the oldest thing waiting in it, or, when nothing does, what works in it and what finished last.
            if let hero {
                NeedsYouHero(hero: hero, allowed: { NeedsYouHero.hold(hero, waiting: Set(waits.map(\.waiting.requestId)), in: $hold, reduceMotion: reduceMotion) }, failed: { hold.clear(ifFor: hero.requestId) }) { queue in
                    deciding = DecideRequest(slot: hero.slot, requestId: hero.requestId, queue: queue)
                }
                .id(hero.requestId)
                .onAppear { hold.drop(unless: hero.requestId) }
                .transition(.opacity.combined(with: .scale(scale: 0.97)))
                .listRowSeparator(.hidden)
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets(top: 4, leading: 16, bottom: 8, trailing: 16))
                .selectionDisabled()
            } else if !mine.isEmpty {
                CalmCard(calm: calmOf(mine, in: project, elsewhere: elsewhere), now: now) { slot in open = slot }
                    .transition(.opacity.combined(with: .scale(scale: 0.97)))
                    .listRowSeparator(.hidden)
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets(top: 4, leading: 16, bottom: 8, trailing: 16))
                    .selectionDisabled()
            }
            if offerCoordinator {
                StartCoordinatorRow(busy: startingCoordinator) { confirmingCoordinator = true }
                    .transition(.opacity.combined(with: .scale(scale: 0.97)))
                    .listRowSeparator(.hidden)
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets(top: 4, leading: 16, bottom: 8, trailing: 16))
                    .selectionDisabled()
            }
            if mayShip, !project.isEmpty {
                ShipRow(name: project) { ShipCenter.shared.open(project: project, model: model) }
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
        // In the bar: a large title kept its room but never drew here, so the page opened on a blank strip.
        .navigationTitle(project.isEmpty ? "No project" : project)
        .toolbarTitleDisplayMode(.inline)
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

    /// Whether this Mac can ship from a phone, so a project shows its release.
    private var mayShip: Bool {
        #if DEBUG
            if Fixture.requested != nil { return true }
        #endif
        return model.sync.has("ship")
    }

    /// Whether this Mac has coordinators, so a project may start one.
    private var mayStartCoordinator: Bool {
        #if DEBUG
            if Fixture.requested != nil { return true }
        #endif
        return model.sync.hasCoordinator
    }

    /// Asks the Mac to make a chat of this project its coordinator. The phone knows a project by its name, and the Mac by its
    /// folder: the folder is the one of the Mac's projects with this name.
    private func startCoordinator() {
        guard !startingCoordinator else { return }
        startingCoordinator = true
        Task {
            defer { startingCoordinator = false }
            do {
                #if DEBUG
                    if Fixture.requested != nil {
                        try await Task.sleep(for: .milliseconds(400))
                        return
                    }
                #endif
                guard let folder = try await model.sync.projects().first(where: { $0.name == project })?.id else {
                    throw SyncError("That project isn't on your Mac any more.")
                }
                try await model.sync.startCoordinator(folder)
            } catch {
                coordinatorProblem = error.localizedDescription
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

/// A project with no coordinator: one tap (and a question) makes a chat its coordinator.
private struct StartCoordinatorRow: View {
    let busy: Bool
    let start: () -> Void
    @Environment(\.theme) private var theme

    var body: some View {
        Button(action: start) {
            HStack(spacing: 12) {
                HubMark(size: 20)
                VStack(alignment: .leading, spacing: 2) {
                    Text("Start a coordinator")
                        .font(.lantern(.body).weight(.semibold))
                        .foregroundStyle(theme.ink)
                    Text("One chat hands each piece of work to a thread.")
                        .font(.lantern(.footnote))
                        .foregroundStyle(theme.muted)
                        .lineLimit(2)
                }
                Spacer(minLength: 4)
                if busy {
                    ProgressView().controlSize(.small).tint(theme.muted)
                } else {
                    Image(systemName: "chevron.right")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(theme.faint)
                }
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
            .frame(maxWidth: .infinity, minHeight: 56, alignment: .leading)
            .background(theme.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(theme.line, lineWidth: 0.5))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(busy)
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
