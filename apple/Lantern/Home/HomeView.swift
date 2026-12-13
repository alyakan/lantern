import LanternLink
import LanternProtocol
import LanternStore
import LanternView
import SwiftUI

/// Home, as Saffron & Ink draws it: "Chats" with the tightest usage limit, Search and Settings beside it,
/// what waits on you, Recent or Projects, and the chats. New chat is the tab bar's circle.
struct HomeView: View {
    @Binding var open: String?
    /// Opens New chat.
    var startNew: () -> Void = {}
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @State private var query = ""
    @State private var searching = false
    @FocusState private var searchFocused: Bool
    @State private var settings = false
    #if DEBUG
        @State private var usage = Fixture.requested == .usage
    #else
        @State private var usage = false
    #endif
    #if DEBUG
        @State private var closing: Closing? = Fixture.requested == .teamclose ? Fixture.closingTeam : nil
    #else
        @State private var closing: Closing?
    #endif
    #if DEBUG
        @State private var deciding: DecideRequest? = Fixture.requested == .review ? Fixture.firstDecision : nil
    #else
        @State private var deciding: DecideRequest?
    #endif

    var body: some View {
        TimelineView(.periodic(from: .now, by: 30)) { context in
            list(now: Int(context.date.timeIntervalSince1970 * 1000))
        }
        .navigationTitle("Chats")
        .toolbarTitleDisplayMode(.inlineLarge)
        .toolbar { toolbar }
        // The head's buttons are the ink: saffron is for what you act on.
        .tint(theme.ink)

        .sheet(isPresented: $settings) {
            SettingsView().themed().environment(model)
                .presentationDetents([.medium, .large])
        }
        .sheet(isPresented: $usage) {
            UsageSheet().themed().environment(model)
                .presentationDetents([.medium, .large])
        }
        .sheet(item: $closing) { c in
            CloseChatSheet(closing: c) { if open == c.slot { open = nil } }.themed().environment(model)
        }
        // Review goes through what waits in one sheet: each answered decision gives its place to the next.
        .sheet(isPresented: Binding(get: { deciding != nil }, set: { if !$0 { deciding = nil } })) {
            if let current = deciding {
                DecideSheet(request: $deciding, current: current)
                    .id(current.requestId)
                    .transition(.asymmetric(insertion: .move(edge: .trailing).combined(with: .opacity), removal: .move(edge: .leading).combined(with: .opacity)))
                    .animation(.smooth(duration: 0.35), value: current.requestId)
                    .themed()
                    .environment(model)
                    .presentationDetents([.medium, .large])
                    .presentationDragIndicator(.visible)
            }
        }
    }

    private func list(now: Int) -> some View {
        let s = model.sync.state
        let all = rows(s.chats.filter { s.single == nil || $0.project == s.single?.name }, now: now, seen: model.seen.marks, workingSince: s.workingSince, pins: model.pins.slots)
        let shown = all.filter { matches($0, query) }
        let waiting = cards(s.waiting, chats: s.chats)
        return List(selection: $open) {
            if query.isEmpty, !waiting.isEmpty {
                NeedsYouCard(cards: waiting) {
                    if let first = firstWaiting(s.waiting) { deciding = DecideRequest(slot: first.slot, requestId: first.requestId, queue: true) }
                }
                    .listRowSeparator(.hidden)
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets(top: 6, leading: 0, bottom: 4, trailing: 0))
            }
            // How the chats are listed: neutral, iOS's own switch (saffron is for what you act on).
            if query.isEmpty, !searching, all.count > 1 {
                @Bindable var home = model.home
                Picker("List the chats", selection: $home.grouping) {
                    Text("Recent").tag(Grouping.recent)
                    Text("Projects").tag(Grouping.project)
                }
                .pickerStyle(.segmented)
                .listRowSeparator(.hidden)
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets(top: 8, leading: 0, bottom: 4, trailing: 0))
                .selectionDisabled()
            }
            // Work web Claude sent from claude.ai, waiting for a Run.
            if query.isEmpty, !s.webCards.isEmpty {
                Section {
                    ForEach(s.webCards, id: \.id) { card in
                        WebCardView(card: card, now: now)
                            .listRowSeparator(.hidden)
                            .listRowBackground(Color.clear)
                            .listRowInsets(EdgeInsets(top: 4, leading: 16, bottom: 8, trailing: 16))
                            .selectionDisabled()
                    }
                } header: {
                    SectionHeader(text: "From web Claude")
                }
            }
            // Chats asked for from this phone, not listed yet: at the top, until each is a chat or let go.
            if query.isEmpty, !s.starts.isEmpty {
                Section {
                    ForEach(s.starts, id: \.id) { start in
                        StartRow(start: start, color: s.chats.first { $0.project == start.projectName }?.projectColor)
                            .tag(startTag(start.id))
                            .listRowBackground(open == startTag(start.id) ? theme.raised : theme.surface)
                            .listRowSeparatorTint(theme.line)
                    }
                } header: {
                    SectionHeader(text: "Starting")
                }
            }
            switch model.home.grouping {
            case .recent:
                ForEach(sections(shown)) { section in
                    Section {
                        ForEach(section.rows) { rowView($0, now: now, showProject: true) }
                    } header: {
                        SectionHeader(text: section.label)
                    }
                }
            case .project:
                ForEach(groups(shown)) { group in
                    // A search shows what it found in every project, folded or not.
                    let folded = query.isEmpty && model.home.isFolded(group.project)
                    // Each project is a card: its head, which folds its chats away, and its chats under it.
                    Section {
                        ProjectHeader(group: group, folded: folded) {
                            withAnimation(.smooth(duration: 0.3)) { model.home.toggleFolded(group.project) }
                        }
                        .listRowBackground(theme.surface)
                        .listRowSeparator(folded ? .hidden : .visible, edges: .bottom)
                        .listRowSeparatorTint(theme.line)
                        .selectionDisabled()
                        if !folded {
                            ForEach(group.rows) { rowView($0, now: now, showProject: false) }
                        }
                    }
                }
            }
        }
        .listStyle(.insetGrouped)
        .listSectionSpacing(model.home.grouping == .project ? .custom(12) : .compact)
        .environment(\.defaultMinListHeaderHeight, 28)
        .scrollContentBackground(.hidden)
        .background(theme.ground)
        .refreshable {
            async let waiting: Void = model.sync.refreshWaiting()
            async let web: Void = model.sync.refreshWebCards()
            _ = await (waiting, web)
        }
        .overlay { emptyState(all: all, shown: shown) }
        .safeAreaInset(edge: .top, spacing: 0) {
            VStack(spacing: 0) {
                ConnectionBanner()
                if searching { searchField }
            }
        }
        .animation(.smooth(duration: 0.3), value: searching)
        .animation(.smooth(duration: 0.3), value: shown.map(\.slot))
        .animation(.smooth(duration: 0.3), value: s.starts.map(\.id))
        .animation(.smooth(duration: 0.3), value: s.webCards.map(\.id))
    }

    private func rowView(_ row: Row, now: Int, showProject: Bool) -> some View {
        ChatRow(row: row, now: now, showProject: showProject)
            .tag(row.slot)
            .listRowBackground(open == row.slot ? theme.raised : theme.surface)
            .listRowSeparatorTint(theme.line)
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
                    Button(row.teamKind == .agent ? "Close agent…" : row.teamKind == .lead ? "Close team…" : "Close chat…", systemImage: "xmark", role: .destructive) {
                        closing = closingOf(row)
                    }
                }
            }
    }

    /// Whether this Mac can close the chat from here: a team's only once it can say what that would throw away.
    private func mayClose(_ row: Row) -> Bool {
        #if DEBUG
            if Fixture.requested != nil { return true }
        #endif
        return model.sync.has("close") && (row.teamKind == nil || model.sync.has("teamclose"))
    }

    private func closingOf(_ row: Row) -> Closing {
        Closing(slot: row.slot, title: row.title, team: row.teamKind, busy: row.status == .working || row.status == .needsYou)
    }

    @ViewBuilder
    private func emptyState(all: [Row], shown: [Row]) -> some View {
        let s = model.sync.state
        if !s.chatsLoaded {
            if case let .offline(reason, _) = model.state {
                OfflineView(reason: reason)
            } else {
                ProgressView().controlSize(.large).tint(theme.muted)
            }
        } else if all.isEmpty, s.starts.isEmpty {
            ContentUnavailableView {
                Label("No chats yet", systemImage: "bubble.left.and.bubble.right")
            } description: {
                Text("Chats you start on your Mac, or here, show up in this list.")
            } actions: {
                Button("New chat", action: startNew)
                    .buttonStyle(.glassProminent)
                    .tint(theme.accent)
                    .foregroundStyle(theme.onAccent)
            }
        } else if shown.isEmpty {
            ContentUnavailableView.search(text: query)
        }
    }

    /// The search, opened from the head's Search: a glass field over the list, put away by its ✕.
    private var searchField: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass").foregroundStyle(theme.muted)
            TextField("Search chats", text: $query)
                .font(.lantern(.body))
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.search)
                .focused($searchFocused)
            Button {
                query = ""
                searching = false
            } label: {
                Image(systemName: "xmark.circle.fill")
                    .font(.system(size: 18))
                    .foregroundStyle(theme.faint)
            }
            .accessibilityLabel("Close the search")
        }
        .padding(.horizontal, 14)
        .frame(height: 44)
        .glassEffect(.regular, in: Capsule())
        .padding(.horizontal, 16)
        .padding(.vertical, 6)
        .transition(.move(edge: .top).combined(with: .opacity))
        .onAppear { searchFocused = true }
    }

    @ToolbarContentBuilder private var toolbar: some ToolbarContent {
        // The limit nearest its end, across the providers: a ring and its share, a tap from the rest of them.
        if let t = tightest(plan: model.sync.state.plan, providers: model.sync.state.providerUsage, now: Int(Date().timeIntervalSince1970 * 1000)) {
            ToolbarItem(placement: .topBarTrailing) {
                Button { usage = true } label: { UsagePill(t: t) }
            }
        }
        ToolbarSpacer(.fixed, placement: .topBarTrailing)
        ToolbarItem(placement: .topBarTrailing) {
            Button {
                searching.toggle()
                if !searching { query = "" }
            } label: {
                Image(systemName: "magnifyingglass")
            }
            .keyboardShortcut("f", modifiers: .command)
            .accessibilityLabel("Search chats")
        }
        ToolbarItem(placement: .topBarTrailing) {
            Button { settings = true } label: {
                Image(systemName: "gearshape")
            }
            .keyboardShortcut(",", modifiers: .command)
            .accessibilityLabel("Settings")
        }
    }
}

struct SectionHeader: View {
    let text: String
    @Environment(\.theme) private var theme

    var body: some View {
        Text(text)
            .font(.lantern(.footnote).weight(.semibold))
            .foregroundStyle(theme.muted)
            .textCase(nil)
            .padding(.top, 2)
    }
}

/// A project's head, at the top of its card: its tile, its name, how its chats stand, and a chevron. A tap folds its chats away
/// under it, or opens them again (remembered on this phone).
struct ProjectHeader: View {
    let group: LanternView.Group
    let folded: Bool
    let toggle: () -> Void
    @Environment(\.theme) private var theme

    private var name: String { group.project.isEmpty ? "No project" : group.project }
    private var chats: String { group.rows.count == 1 ? "1 chat" : "\(group.rows.count) chats" }

    var body: some View {
        Button(action: toggle) {
            HStack(spacing: 12) {
                ProjectTile(initial: group.initial.isEmpty ? "·" : group.initial, color: group.color, size: 40)
                VStack(alignment: .leading, spacing: 2) {
                    Text(name)
                        .font(.lantern(.body).weight(.semibold))
                        .foregroundStyle(theme.ink)
                        .lineLimit(1)
                    standing
                        .font(.lantern(.footnote))
                        .lineLimit(1)
                }
                Spacer(minLength: 8)
                if folded, group.needsYou == 0, group.unread > 0 {
                    Dot(color: theme.ink)
                }
                Image(systemName: "chevron.right")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(theme.faint)
                    .rotationEffect(.degrees(folded ? 0 : 90))
            }
            .padding(.vertical, 4)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .sensoryFeedback(.selection, trigger: folded)
        .accessibilityLabel("\(name), \(chats)\(group.needsYou > 0 ? ", \(group.needsYou) need you" : "")\(group.working > 0 ? ", \(group.working) working" : "")")
        .accessibilityValue(folded ? "Folded" : "Open")
        .accessibilityHint(folded ? "Shows its chats" : "Folds its chats away")
    }

    /// "8 chats · 1 needs you · 2 working": what waits on you in saffron, what works in its colour.
    private var standing: Text {
        var line = Text(chats).foregroundStyle(theme.muted)
        if group.needsYou > 0 {
            line = line + Text(" · ").foregroundStyle(theme.faint) + Text(group.needsYou == 1 ? "1 needs you" : "\(group.needsYou) need you").foregroundStyle(theme.accentInk).fontWeight(.semibold)
        }
        if group.working > 0 {
            line = line + Text(" · ").foregroundStyle(theme.faint) + Text("\(group.working) working").foregroundStyle(theme.working)
        }
        return line
    }
}

/// What waits on you, above the chats, in one row: a saffron dot, how many, what and where, and Review, which goes through
/// them, the oldest first.
struct NeedsYouCard: View {
    let cards: [Card]
    let go: () -> Void
    @Environment(\.theme) private var theme

    var body: some View {
        Button(action: go) {
            HStack(spacing: 12) {
                Dot(color: theme.accent)
                VStack(alignment: .leading, spacing: 2) {
                    Text(cards.count == 1 ? "1 chat needs you" : "\(cards.count) chats need you")
                        .font(.lantern(.body).weight(.semibold))
                        .foregroundStyle(theme.ink)
                    Text(needsSummary(cards))
                        .font(.lantern(.footnote))
                        .foregroundStyle(theme.muted)
                        .lineLimit(1)
                }
                Spacer(minLength: 4)
                Text("Review")
                    .font(.lantern(.footnote).weight(.semibold))
                    .foregroundStyle(theme.onAccent)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 7)
                    .background(theme.accent, in: Capsule())
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
            .background(theme.surface, in: RoundedRectangle(cornerRadius: 26, style: .continuous))
        }
        .buttonStyle(.plain)
        .accessibilityHint("Goes through what waits, the oldest first")
    }
}

/// A quiet line under the title while the Mac can't be reached, with Try again.
struct ConnectionBanner: View {
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme

    var body: some View {
        Group {
            switch model.state {
            case .offline where model.sync.state.chatsLoaded:
                pill(icon: "wifi.exclamationmark", text: "Can't reach your Mac", action: "Try again") { model.connection.resume() }
            case .connecting where model.sync.state.chatsLoaded:
                pill(icon: nil, text: "Connecting…", action: nil) {}
            default:
                EmptyView()
            }
        }
        .animation(.smooth(duration: 0.3), value: model.state)
    }

    private func pill(icon: String?, text: String, action: String?, run: @escaping () -> Void) -> some View {
        HStack(spacing: 8) {
            if let icon { Image(systemName: icon).foregroundStyle(theme.muted) } else { ProgressView().controlSize(.mini) }
            Text(text).foregroundStyle(theme.ink2)
            if let action {
                Button(action, action: run)
                    .font(.lantern(.footnote).weight(.semibold))
                    .foregroundStyle(theme.accentInk)
            }
        }
        .font(.lantern(.footnote))
        .padding(.horizontal, 14)
        .padding(.vertical, 8)
        .glassEffect(.regular, in: Capsule())
        .padding(.vertical, 6)
        .transition(.move(edge: .top).combined(with: .opacity))
    }
}

/// Home before anything came from the Mac and it can't be reached: why, Try again, and an address to try instead.
struct OfflineView: View {
    let reason: String
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @State private var address = ""
    @State private var problem: String?
    @State private var trying = false

    var body: some View {
        VStack(spacing: 18) {
            Image(systemName: "laptopcomputer.slash")
                .font(.system(size: 44, weight: .light))
                .foregroundStyle(theme.faint)
            VStack(spacing: 6) {
                Text("Can't reach your Mac")
                    .font(.lantern(.heading))
                    .foregroundStyle(theme.ink)
                Text(reason)
                    .font(.lantern(.callout))
                    .foregroundStyle(theme.muted)
                    .multilineTextAlignment(.center)
            }
            Button("Try again") { model.connection.resume() }
                .buttonStyle(.glassProminent)
                .tint(theme.accent)
                .foregroundStyle(theme.onAccent)
            VStack(alignment: .leading, spacing: 6) {
                Text("Or type its address")
                    .font(.lantern(.footnote))
                    .foregroundStyle(theme.muted)
                HStack {
                    TextField("192.168.1.20 or a Tailscale address", text: $address)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .keyboardType(.URL)
                        .submitLabel(.go)
                        .onSubmit(tryAddress)
                    if trying { ProgressView().controlSize(.small) }
                }
                .padding(12)
                .background(theme.surface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                if let problem {
                    Text(problem).font(.lantern(.footnote)).foregroundStyle(theme.del)
                }
            }
            .padding(.top, 8)
        }
        .padding(28)
        .frame(maxWidth: 420)
    }

    private func tryAddress() {
        let text = address.trimmingCharacters(in: .whitespaces)
        guard !text.isEmpty else { return }
        trying = true
        Task {
            problem = await model.useAddress(text)
            trying = false
        }
    }
}
