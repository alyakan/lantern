import LanternLink
import LanternStore
import LanternView
import SwiftUI

/// The app's first choice: pair with a Mac, or show its chats. A chats list is home; a chat is pushed onto it (on an iPad, or a
/// phone held wide, the chat sits beside the list).
struct RootView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme

    var body: some View {
        Group {
            #if DEBUG
                if Fixture.requested == .live {
                    LiveCardPreview()
                } else if Fixture.requested == .shiplive {
                    ShipLivePreview()
                } else if model.state == .unpaired {
                    PairView()
                } else {
                    ChatsView()
                }
            #else
                if model.state == .unpaired {
                PairView()
            } else {
                ChatsView()
            }
            #endif
        }
        .tint(theme.ink)
        .animation(.calm(.smooth(duration: 0.35)), value: model.state == .unpaired)
        // The Ship card's Publish on the lock screen is a link to here: it opens a screen that asks again (with Face ID after).
        .onOpenURL { url in
            guard model.state != .unpaired else { return }
            ShipCenter.shared.open(url: url)
        }
        .sheet(item: Bindable(ShipCenter.shared).target) { target in
            ShipSheet(target: target)
                .themed()
                .environment(model)
        }
        .alert("Couldn't open the release", isPresented: Binding(get: { ShipCenter.shared.problem != nil }, set: { if !$0 { ShipCenter.shared.problem = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(ShipCenter.shared.problem ?? "")
        }
        #if DEBUG
            // `-fixture ship -at ready` (and running, publish, failed, untrusted): the Ship screen open on a made-up card.
            .task {
                // `-openurl <link>`: follows a lock-screen link as if it had been tapped (the simulator asks "Open in Lantern?" and
                // can't be tapped from a script; that prompt is itself the proof the scheme is the app's).
                let args = ProcessInfo.processInfo.arguments
                if Fixture.requested == .ship, let i = args.firstIndex(of: "-openurl"), i + 1 < args.count, let url = URL(string: args[i + 1]) {
                    ShipCenter.shared.open(url: url)
                    return
                }
                guard Fixture.requested == .ship, let at = Fixture.at, at != "row", at != "link" else { return }
                ShipCenter.shared.open(folder: "/Users/aly/dev/lantern", name: "lantern", publish: at == "publish")
            }
        #endif
    }
}

/// The app's tabs: Chats and Work (Insights joins them), and beside them the tab bar's circle, New chat, which opens its
/// sheet and leaves the tab you were on.
enum AppTab: Hashable {
    case chats, work, new
}

/// The chats list with the open chat: a stack on a phone, side by side on an iPad.
struct ChatsView: View {
    @Environment(AppModel.self) private var model
    @Environment(PushCenter.self) private var push
    @Environment(\.theme) private var theme
    @Environment(\.horizontalSizeClass) private var width
    #if DEBUG
        @State private var tab = Fixture.requested == .work ? AppTab.work : .chats
    #else
        @State private var tab = AppTab.chats
    #endif
    /// The project whose chats are open (a phone pushes it over Home; an iPad shows it beside the projects).
    #if DEBUG
        @State private var project: String? = Fixture.openProject
    #else
        @State private var project: String?
    #endif
    #if DEBUG
        @State private var open: String? = Fixture.openSlot
        // `-at inproject`: opened from lantern's inbox, as its project page passes it (by name).
        @State private var newChat: NewChatDraft? = Fixture.requested == .newchat
            ? NewChatDraft(text: Fixture.at == "typed" ? "In fuelfox, make the weekly chart start on Monday" : "", project: Fixture.at == "inproject" ? "lantern" : nil) : nil
    #else
        @State private var open: String?
        @State private var newChat: NewChatDraft?
    #endif
    /// The iPad's columns start shown (with `.automatic` the sidebar hides in portrait).
    @State private var columns: NavigationSplitViewVisibility = .all
    /// The iPad window's width, for hiding the sidebar while a chat's panel is open in a narrow window.
    @State private var windowWidth: Double = 0
    /// The columns as they were before a panel hid the sidebar, to put them back when it closes.
    @State private var columnsBeforePanel: NavigationSplitViewVisibility?
    /// The chat an iPad reopens at its next launch, saved when one is opened.
    @AppStorage("lastOpenChat") private var lastOpenChat = ""
    /// The project whose page was open in an iPad's sidebar when it went to Work, to come back to.
    @State private var projectBeforeWork: String?
    /// The piece of work an iPad shows beside the list, and what became of the steps asked for (the row and the page both say it).
    @State private var workPicked: String?
    @State private var workSteps = WorkSteps()
    /// Whether this launch has tried to reopen the last chat, so a later deliberate close isn't undone.
    @State private var reopened = false

    /// New chat's circle, apart from the tabs: iOS 27's prominent tab. iOS 26 has one separate circle, the search slot.
    private static var newChatRole: TabRole {
        #if compiler(>=6.4) // CI builds with Xcode 26, whose SDK doesn't have .prominent.
            if #available(iOS 27.0, *) { return .prominent }
        #endif
        return .search
    }

    var body: some View {
        Group {
            if width == .regular {
                iPad
            } else {
                phone
            }
        }
        .tint(theme.ink)
        .sheet(item: $newChat) { draft in
            NewChatSheet(draft: draft) { id in
                tab = .chats
                open = startTag(id)
            }
            .themed()
            .environment(model)
            .presentationDetents([.large])
        }
        // A chat opened from anywhere (a notification, a new chat, a search) opens in its project.
        .onAppear { followOpen(); reopenLast() }
        .onChange(of: open) { _, now in
            followOpen()
            // A real chat left open is the one to reopen next launch; a start's page and a close leave the saved slot alone.
            if let now, startIdOf(now) == nil { lastOpenChat = now }
        }
        .onChange(of: model.sync.state.chats) { _, _ in reopenLast() }
        // Back from a project's chat to Home lets the chat go, as a list does by itself: the same project opens its coordinator again.
        .onChange(of: project) { _, now in
            if now == nil, width == .compact, let open, coordinatorOf(model.sync.state.chats, project: model.sync.state.chats.first { $0.slot == open }?.project ?? "") != nil { self.open = nil }
        }
        // A tapped notification opens its chat (once the chats are listed, so a chat the phone hasn't heard of yet still opens).
        .task(id: push.opening) {
            guard let slot = push.opening else { return }
            newChat = nil
            tab = .chats
            open = slot
            push.opening = nil
        }
        // A start's page becomes its chat once the Mac has made it, keeping what was typed in its box; let go, it closes.
        .onChange(of: model.sync.state.starts) { _, starts in
            let next = openAfterStarts(open, starts)
            guard next != open else { return }
            if let id = startIdOf(open), let slot = next {
                let typed = model.drafts.load(id)
                if !typed.isEmpty { model.drafts.save(slot, typed) }
                model.drafts.save(id, "")
                // The pastes held above its box go with it, whether or not any words were typed.
                let pasted = model.drafts.held(id)
                if !pasted.isEmpty { model.drafts.setHeld(slot, pasted) }
                model.drafts.setHeld(id, [])
            }
            open = next
        }
    }

    /// The phone's layout: the tabs, with the chats list and the open chat stacked.
    private var phone: some View {
        TabView(selection: Binding(get: { tab }, set: { picked in
            // In a project, a new chat starts in it.
            if picked == .new { newChat = NewChatDraft(project: project) } else { tab = picked }
        })) {
            Tab("Chats", systemImage: "bubble.left.and.bubble.right", value: AppTab.chats) {
                chats
            }
            Tab("Work", systemImage: "arrow.triangle.branch", value: AppTab.work) {
                WorkView(openChat: openFromWork)
            }
            Tab("New chat", systemImage: "plus", value: AppTab.new, role: Self.newChatRole) {
                Color.clear
            }
        }
    }

    /// The iPad's layout: one sidebar (its top switches Chats and Work, with New chat's button) beside the chat.
    private var iPad: some View {
        NavigationSplitView(columnVisibility: $columns) {
            NavigationStack {
                Group {
                    if tab == .work {
                        WorkView(openChat: openFromWork, beside: WorkBeside(picked: $workPicked, steps: workSteps))
                    } else {
                        HomeView(project: $project, open: $open, sideBySide: true, startNew: { newChat = NewChatDraft() })
                    }
                }
                .safeAreaInset(edge: .bottom, spacing: 0) { SidebarFoot { newChat = NewChatDraft() } }
                // One surface for the whole column: iOS's grey sidebar colour would show behind the picker and the bar.
                .background(theme.ground.ignoresSafeArea())
                .toolbarBackground(theme.ground, for: .navigationBar)
                .toolbarBackground(.visible, for: .navigationBar)
                // Tapping a project shows its page in the sidebar; Back returns to the projects.
                .navigationDestination(item: $project) { p in
                    sidebarProject(p)
                        .toolbarTitleDisplayMode(.inline)
                        .safeAreaInset(edge: .bottom, spacing: 0) { SidebarFoot { newChat = NewChatDraft(project: p) } }
                        .background(theme.ground.ignoresSafeArea())
                        .toolbarBackground(theme.ground, for: .navigationBar)
                        .toolbarBackground(.visible, for: .navigationBar)
                }
                // The switch is the bar's title: it already says which of the two you are on.
                .toolbar {
                    ToolbarItem(placement: .principal) {
                        Picker("Show", selection: $tab) {
                            Text("Chats").tag(AppTab.chats)
                            Text("Work").tag(AppTab.work)
                        }
                        .pickerStyle(.segmented)
                        .frame(width: 168)
                    }
                }
            }
            .navigationSplitViewColumnWidth(min: 300, ideal: 320, max: 400)
        } detail: {
            // The chat stays where it was under Work, so coming back finds it as it was left. Nothing in it answers a key or a drop there.
            detail
                .environment(\.panelOpened) { open in panelChanged(open) }
                .environment(\.underWork, tab == .work)
                .disabled(tab == .work)
                .accessibilityHidden(tab == .work)
                .overlay {
                    if tab == .work {
                        WorkBesidePage(picked: workPicked, steps: workSteps, openChat: openFromWork)
                    }
                }
        }
        #if DEBUG
            // `-fixture chat -at towork`: goes to Work a moment after launch, as Command 2 would; `towork-back` comes back after,
            // `towork-hidden` then hides the list.
            .task {
                guard let at = Fixture.at, at.hasPrefix("towork") else { return }
                try? await Task.sleep(for: .seconds(1))
                tab = .work
                try? await Task.sleep(for: .seconds(1))
                if at == "towork-back" { tab = .chats }
                if at == "towork-hidden" { columns = .detailOnly }
            }
        #endif
        // Work's list needs the sidebar, and its root: a project's page over it, or a chat's panel in its place, waits for Chats.
        .onChange(of: tab) { _, now in
            if now == .work {
                projectBeforeWork = project
                project = nil
                columns = .all
            } else {
                if project == nil { project = projectBeforeWork }
                projectBeforeWork = nil
                if columnsBeforePanel != nil { columns = .detailOnly }
            }
        }
        .onAppear {
            // A window grown from the phone's layout on its Work tab.
            guard tab == .work, project != nil else { return }
            projectBeforeWork = project
            project = nil
        }
        .navigationSplitViewStyle(.balanced)
        .onGeometryChange(for: Double.self) { Double($0.size.width) } action: { windowWidth = $0 }
        .background { keys }
    }

    /// Command 1 and Command 2 go to Chats and Work, with the sidebar shown or not. Holding Command lists them by name.
    private var keys: some View {
        Group {
            Button("Chats") { tab = .chats }.keyboardShortcut("1", modifiers: .command)
            Button("Work") { tab = .work }.keyboardShortcut("2", modifiers: .command)
        }
        .opacity(0)
        .accessibilityHidden(true)
    }

    /// A piece of work's chat opens on Chats, in its project.
    private func openFromWork(_ slot: String) {
        open = slot
        tab = .chats
    }

    /// A chat's panel opening in a window too narrow for sidebar, chat and panel: the sidebar slides away, and comes back
    /// (as it was) when the panel closes.
    private func panelChanged(_ open: Bool) {
        if hidesSidebar(panelOpen: open, windowWidth: windowWidth), columnsBeforePanel == nil {
            columnsBeforePanel = columns
            withAnimation(.calm(.smooth(duration: 0.3))) { columns = .detailOnly }
        }
        if !open, let before = columnsBeforePanel {
            withAnimation(.calm(.smooth(duration: 0.3))) { columns = before }
            columnsBeforePanel = nil
        }
    }

    /// The chat beside the list: its page, or the panel that says to pick one.
    @ViewBuilder private var detail: some View {
        if let id = startIdOf(open) {
            StartingChatView(id: id) { newChat = $0 }
                .id(open)
                .toolbar(width == .compact ? .hidden : .automatic, for: .tabBar)
        } else if let open {
            // A thread opens on top of the chat that started it, so Back goes to that chat.
            let stack = threadStack(open: open, chats: model.sync.state.chats)
            ChatStack(root: stack.root ?? open, threads: stack.threads, startNew: { newChat = NewChatDraft(project: $0) }) { self.open = $0 }
                .id(open)
                // On a phone a chat has the whole screen; its box sits where the tab bar was.
                .toolbar(width == .compact ? .hidden : .automatic, for: .tabBar)
        } else {
            NoChatView()
        }
    }

    private var chats: some View {
        NavigationSplitView(columnVisibility: $columns) {
            // Inside the split view every column reads as compact, so whether they stand side by side is told from here.
            HomeView(project: $project, open: $open, sideBySide: width == .regular, startNew: { newChat = NewChatDraft() })
                .navigationSplitViewColumnWidth(min: 300, ideal: 340, max: 400)
        } content: {
            if let project {
                if let coordinator = coordinatorOf(model.sync.state.chats, project: project) {
                    if width == .compact {
                        // A project with a coordinator is that chat: on a phone the project's page is the chat itself (its
                        // threads are in the chat), so Back goes to Home.
                        projectChat(project, coordinator: coordinator)
                    } else {
                        // On an iPad the chat opens beside its threads, and the chats beside it.
                        ThreadsSheet(slot: coordinator, column: project) { open = $0 }
                            .navigationSplitViewColumnWidth(min: 320, ideal: 380, max: 440)
                    }
                } else {
                    ProjectInboxView(project: project, open: $open, sideBySide: width == .regular)
                        .navigationSplitViewColumnWidth(min: 320, ideal: 380, max: 440)
                }
            } else {
                NoProjectView()
            }
        } detail: {
            detail
        }
        .navigationSplitViewStyle(.balanced)
    }
}

extension ChatsView {
    /// The sidebar's page for a project on an iPad: its threads (a project with a coordinator), else its inbox.
    @ViewBuilder func sidebarProject(_ project: String) -> some View {
        if let coordinator = coordinatorOf(model.sync.state.chats, project: project) {
            ThreadsSheet(slot: coordinator, column: project) { self.open = $0 }
        } else {
            ProjectInboxView(project: project, open: $open, sideBySide: true)
        }
    }

    /// A phone's page for a project with a coordinator: the chat that was opened in it (a thread, say), else the coordinator.
    func projectChat(_ project: String, coordinator: String) -> some View {
        let chats = model.sync.state.chats
        let target = open.flatMap { slot in chats.contains { $0.slot == slot && ($0.project ?? "") == project } ? slot : nil } ?? coordinator
        let stack = threadStack(open: target, chats: chats)
        return ChatStack(root: stack.root ?? target, threads: stack.threads, startNew: { newChat = NewChatDraft(project: $0) }) { self.open = $0 }
            .id(target)
            .toolbar(.hidden, for: .tabBar)
    }

    /// An iPad reopens the chat that was open at its last launch, once the chats are listed and nothing else opened one.
    func reopenLast() {
        guard !reopened, width == .regular, open == nil, !model.sync.state.chats.isEmpty else { return }
        #if DEBUG
            if Fixture.openSlot != nil { return }
        #endif
        reopened = true
        open = chatToReopen(saved: lastOpenChat, chats: model.sync.state.chats)
    }

    /// The project of the open chat (or of the chat being started), so the chat sits in its project's inbox.
    func followOpen() {
        guard let open else { return }
        let s = model.sync.state
        let home = startIdOf(open).flatMap { id in s.starts.first { $0.id == id }?.projectName } ?? s.chats.first { $0.slot == open }.map { $0.project ?? "" }
        guard let home, home != project else { return }
        // An iPad's sidebar is on Work: the project's page waits for Chats.
        if tab == .work, width == .regular { projectBeforeWork = home } else { project = home }
    }
}

/// What an iPad shows beside the list before a chat is picked.
struct NoChatView: View {
    @Environment(\.theme) private var theme

    var body: some View {
        VStack(spacing: 10) {
            Image(systemName: "bubble.left.and.text.bubble.right")
                .font(.system(size: 40, weight: .light))
                .foregroundStyle(theme.faint)
            Text("Pick a chat")
                .font(.lantern(.heading))
                .foregroundStyle(theme.ink)
            Text("Its messages, steps and changes show here.")
                .font(.lantern(.callout))
                .foregroundStyle(theme.muted)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(theme.ground)
    }
}

#if DEBUG
    #Preview {
        RootView().themed().environment(Fixture.home.model(appVersion: "0.1.0"))
    }
#endif
