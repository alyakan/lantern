import LanternLink
import LanternProtocol
import LanternStore
import LanternView
import SwiftUI

/// Home, as Saffron & Ink draws it: "Chats" with the tightest usage limit, Search and Settings beside it, the oldest thing
/// waiting on you as a large card (allowed or denied right there), then the projects. A project opens its chats as an inbox;
/// a search lists the chats it finds across them. New chat is the tab bar's circle.
struct HomeView: View {
    /// The project whose chats are open.
    @Binding var project: String?
    @Binding var open: String?
    /// The columns stand side by side (an iPad), so the open project's page and the open chat are on screen beside Home.
    var sideBySide = false
    /// Opens New chat.
    var startNew: () -> Void = {}
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    /// The card just swiped to allow, kept while its check plays though the Mac has stopped listing the ask.
    @State private var hold = HeroHold()
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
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
        @State private var deciding: DecideRequest? = Fixture.requested == .review ? Fixture.firstDecision : nil
    #else
        @State private var deciding: DecideRequest?
    #endif

    var body: some View {
        TimelineView(.periodic(from: .now, by: 30)) { context in
            list(now: Int(context.date.timeIntervalSince1970 * 1000))
        }
        // On an iPad the bar holds the switch between Chats and Work, which names the page.
        .navigationTitle(sideBySide ? "" : "Chats")
        .toolbarTitleDisplayMode(sideBySide ? .inline : .inlineLarge)
        .toolbar { toolbar }
        // The head's buttons are the ink: saffron is for what you act on.
        .tint(theme.ink)

        .sheet(isPresented: $settings) {
            SettingsView().themed().environment(model)
                .halfOrFullSheet()
        }
        .sheet(isPresented: $usage) {
            UsageSheet().themed().environment(model)
                .halfOrFullSheet()
        }
        // Review goes through what waits in one sheet: each answered decision gives its place to the next.
        .decideSheet($deciding)
    }

    /// Picking a project opens it. A project with a coordinator is that chat: a phone's page for it is the coordinator's chat
    /// itself (see ChatsView), and an iPad opens the chat beside the project's threads.
    /// Whether this Mac can ship from a phone.
    private var mayShip: Bool {
        #if DEBUG
            if Fixture.requested != nil { return true }
        #endif
        return model.sync.has("ship")
    }

    private var picking: Binding<String?> {
        Binding(get: { project }, set: { picked in
            project = picked
            if sideBySide, let picked, let coordinator = coordinatorOf(model.sync.state.chats, project: picked) { open = coordinator }
        })
    }

    private func list(now: Int) -> some View {
        let s = model.sync.state
        let all = rows(s.chats.filter { s.single == nil || $0.project == s.single?.name }, now: now, seen: model.seen.marks, workingSince: s.workingSince, pins: model.pins.slots)
        let found = query.isEmpty ? all : all.filter { matches($0, query) }
        // On the iPad, Home stands beside the open project's page (which has its own card) and the open chat (which docks its
        // asks in its box): the card skips what those show, so one ask is on the screen once. On the iPhone they cover Home.
        let waits = cards(s.waiting, chats: s.chats)
        var skip = sideBySide ? askedIn(open, waiting: s.waiting, chats: s.chats) : []
        if sideBySide, let project {
            skip.formUnion(waits.filter { ($0.chat?.project?.trimmingCharacters(in: .whitespaces) ?? "") == project }.map(\.waiting.requestId))
        }
        let hero = hold.shown(heroOf(waits, skipping: skip))
        let elsewhere = waits.contains { skip.contains($0.waiting.requestId) }
        return List(selection: picking) {
            if query.isEmpty, let hero {
                NeedsYouHero(hero: hero, allowed: { NeedsYouHero.hold(hero, waiting: Set(waits.map(\.waiting.requestId)), in: $hold, reduceMotion: reduceMotion) }, failed: { hold.clear(ifFor: hero.requestId) }) { queue in
                    deciding = DecideRequest(slot: hero.slot, requestId: hero.requestId, queue: queue)
                }
                .id(hero.requestId)
                .onAppear { hold.drop(unless: hero.requestId) }
                .transition(.opacity.combined(with: .scale(scale: 0.97)))
                .listRowSeparator(.hidden)
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets(top: 6, leading: 16, bottom: 0, trailing: 16))
                .selectionDisabled()
            } else if query.isEmpty, s.chatsLoaded, !all.isEmpty {
                // Nothing needs you: the card's place holds what works and what finished last, so the page keeps its shape.
                CalmCard(calm: calmOf(all, elsewhere: elsewhere), now: now) { slot in
                    project = all.first { $0.slot == slot }?.project ?? project
                    open = slot
                }
                .transition(.opacity.combined(with: .scale(scale: 0.97)))
                .listRowSeparator(.hidden)
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets(top: 6, leading: 16, bottom: 0, trailing: 16))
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
            // What waits for the Mac couldn't be written down on this phone (closing the app now would lose it), or some of what was
            // kept couldn't be read back.
            if query.isEmpty, let problem = model.sync.keepProblem ?? model.sync.readProblem {
                Label(problem, systemImage: "exclamationmark.triangle.fill")
                    .font(.lantern(.footnote))
                    .foregroundStyle(theme.del)
                    .listRowSeparator(.hidden)
                    .listRowBackground(Color.clear)
                    .selectionDisabled()
            }
            // Messages that didn't go and aren't shown in a chat: kept until each is sent to a chat or let go.
            if query.isEmpty, !model.sync.notSent.isEmpty {
                Section {
                    ForEach(model.sync.notSent, id: \.clientId) { held in
                        NotSentCard(held: held, chats: s.chats, now: now)
                            .listRowSeparator(.hidden)
                            .listRowBackground(Color.clear)
                            .listRowInsets(EdgeInsets(top: 4, leading: 16, bottom: 8, trailing: 16))
                            .selectionDisabled()
                    }
                } header: {
                    SectionHeader(text: "Not sent")
                }
            }
            // Chats asked for from this phone, not listed yet: at the top, until each is a chat or let go.
            if query.isEmpty, !s.starts.isEmpty {
                Section {
                    ForEach(s.starts, id: \.id) { start in
                        Button {
                            project = start.projectName
                            open = startTag(start.id)
                        } label: {
                            StartRow(start: start, color: s.chats.first { $0.project == start.projectName }?.projectColor)
                        }
                        .buttonStyle(.plain)
                        .listRowBackground(theme.ground)
                        .listRowSeparator(.hidden)
                        .selectionDisabled()
                    }
                } header: {
                    SectionHeader(text: "Starting")
                }
            }
            // With no chats there is no list, and its label would sit over the empty page's own words.
            if query.isEmpty, !all.isEmpty {
                Section {
                    ForEach(groups(all)) { group in
                        ProjectRow(group: group, now: now)
                            .tag(group.project)
                            .listRowBackground(project == group.project ? theme.raised : theme.ground)
                            .listRowSeparator(.hidden)
                            .listRowInsets(EdgeInsets(top: 4, leading: 16, bottom: 4, trailing: 16))
                            // A project with a coordinator opens as its chat, so its release is one long press away.
                            .contextMenu {
                                if mayShip, !group.project.isEmpty {
                                    Button("Ship…", systemImage: "shippingbox") { ShipCenter.shared.open(project: group.project, model: model) }
                                }
                            }
                    }
                } header: {
                    SectionHeader(text: "Projects")
                }
            } else if !query.isEmpty {
                // A search finds chats in every project: a tap opens the chat in its project.
                Section {
                    ForEach(found) { row in
                        Button {
                            project = row.project
                            open = row.slot
                        } label: {
                            InboxRow(row: row, now: now, showProject: true)
                        }
                        .buttonStyle(.plain)
                        .listRowBackground(theme.ground)
                        .listRowSeparator(.hidden)
                        .selectionDisabled()
                    }
                }
            }
        }
        .listStyle(.plain)
        .environment(\.defaultMinListHeaderHeight, 28)
        .scrollContentBackground(.hidden)
        .background(theme.ground)
        .refreshable {
            async let waiting: Void = model.sync.refreshWaiting()
            async let web: Void = model.sync.refreshWebCards()
            _ = await (waiting, web)
        }
        .overlay { emptyState(all: all, shown: found) }
        .safeAreaInset(edge: .top, spacing: 0) {
            VStack(spacing: 0) {
                ConnectionBanner()
                if searching { searchField }
            }
        }
        .animation(.smooth(duration: 0.3), value: searching)
        .animation(.smooth(duration: 0.35), value: hero?.requestId)
        .animation(.smooth(duration: 0.3), value: found.map(\.slot))
        .animation(.smooth(duration: 0.3), value: s.starts.map(\.id))
        .animation(.smooth(duration: 0.3), value: s.webCards.map(\.id))
        .animation(.smooth(duration: 0.3), value: model.sync.notSent.map(\.clientId))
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
        // The limit nearest its end, across the providers: a ring and its share, a tap from the rest of them. (An iPad has it, and
        // Settings, at the foot of its sidebar: see SidebarFoot.)
        if !sideBySide, let t = tightest(plan: model.sync.state.plan, providers: model.sync.state.providerUsage, now: Int(Date().timeIntervalSince1970 * 1000)) {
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
        if !sideBySide {
            ToolbarItem(placement: .topBarTrailing) {
                Button { settings = true } label: {
                    Image(systemName: "gearshape")
                }
                .keyboardShortcut(",", modifiers: .command)
                .accessibilityLabel("Settings")
            }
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
