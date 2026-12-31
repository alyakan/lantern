import LanternProtocol
import LanternStore
import LanternSync
import LanternView
import SwiftUI

/// One chat: what was said and done, newest at the foot, with the message box under it.
struct ChatScreen: View {
    let slot: String
    /// Opens another chat in this one's place (the inbox in the bar picks one).
    var switchTo: (String) -> Void = { _ in }
    /// Opens one of this chat's threads on top of it.
    var openThread: (String) -> Void = { _ in }
    /// Opens its Threads page, which grows out of the button in the bar.
    var openThreads: () -> Void = {}
    /// Goes from a thread to the chat that started it, where that isn't the page before.
    var toParent: (() -> Void)?
    var threadsZoom: Namespace.ID?
    /// Opens New chat in a project (nil: there is no way to it from where this chat is shown).
    var startNew: ((String?) -> Void)?
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @Environment(\.horizontalSizeClass) private var widthClass
    @Environment(\.panelOpened) private var panelOpened
    #if DEBUG
        @State private var draft = Fixture.requested == .terminal ? (Fixture.at == "empty" ? "!" : "!git status --short") : ""
        @State private var running: RunRequest? = Fixture.requested == .terminal && Fixture.at == "run" ? RunRequest(command: "npm test -- mobile/src/net") : nil
    #else
        @State private var draft = ""
        @State private var running: RunRequest?
    #endif
    @State private var activity: StepsRow?
    /// Which screen of this chat this is, so Sync counts it apart from another showing the same chat.
    @State private var screen = UUID().uuidString
    /// The thread whose question the user pressed Answer on: it docks where the box is until it is answered.
    @State private var answering: String?
    /// The request id of the question that was docked from a card: a later question of the same thread waits for its own Answer.
    @State private var answeringId: String?
    /// A thread named in a sheet's words, opened once the sheet has closed.
    @State private var afterSheet: String?
    /// The thread whose Ready to merge sheet its card opened.
    @State private var mergeFor: MergeTarget?
    /// The Cards deck open full screen, by its message's id.
    #if DEBUG
        @State private var deck: DeckRequest? = Fixture.requested == .chat && ["deck", "deckend"].contains(Fixture.at ?? "") ? DeckRequest(id: "d1") : nil
    #else
        @State private var deck: DeckRequest?
    #endif
    /// On an iPad, what stands beside the chat instead of a sheet: its Changes, or a deck. One at a time.
    @State private var panel: ChatPanel?
    @State private var problem: String?
    /// A thread's raw work is folded behind "Show the raw work" until asked for.
    @State private var rawShown = false
    /// Photos attached to the next message.
    @Environment(\.underWork) private var underWork
    @State private var photos: [PickedImage] = []
    /// Pictures held over the chat, and those let go there, for its box to take.
    #if DEBUG
        // `-fixture chat -at dropping`: the box as it is while pictures are held over the chat.
        @State private var dropping = Fixture.at == "dropping"
    #else
        @State private var dropping = false
    #endif
    @State private var dropped: [NSItemProvider] = []
    /// The message box is there to take them, not a question in its place.
    @State private var boxShown = false
    /// Long pastes taken out of the box and held above it, not sent yet.
    @State private var held: [String] = []
    #if DEBUG
        @State private var diff: DiffRequest? = Fixture.requested == .diff ? DiffRequest(files: ["apple/Lantern/Home/HomeView.swift"]) : nil
    #else
        @State private var diff: DiffRequest?
    #endif
    #if DEBUG
        @State private var settings = Fixture.requested == .settings
    #else
        @State private var settings = false
    #endif
    #if DEBUG
        @State private var changes: ChangesRequest? = Fixture.requested == .changes ? ChangesRequest() : nil
        @State private var files = Fixture.requested == .files
        @State private var artifacts = Fixture.requested == .artifacts
    #else
        @State private var changes: ChangesRequest?
        @State private var files = false
        @State private var artifacts = false
    #endif
    @Environment(\.dismiss) private var dismiss
    /// A decision opened whole from the dock's Details.
    @State private var decide: DecideRequest?
    /// Where the chat is scrolled: at its foot until the reader scrolls up.
    @State private var position = ScrollPosition(edge: .bottom)
    /// What of the chat is drawn while its pages come (see PageHold), and how many rows were drawn last.
    @State private var drawn = Drawn()
    /// The chat's motion (ChatMotion.swift): a message flying from the box, and whether the reader is at the foot.
    @State private var flights = SendFlights()
    @State private var foot = FootTracker()
    /// Bumped when pages that stopped coming should be drawn after all.
    @State private var stallTick = 0
    /// The docked ask just swiped to allow: kept on screen while the swipe closes to a check, though the Mac has usually stopped
    /// listing it by then.
    @State private var allowed: AllowedDock?
    /// The timer that ends that hold: a second swipe (after a failed answer) cancels the first one's, so it can't cut this one short.
    @State private var allowedTimer: Task<Void, Never>?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// The chat's highlights, grown out of the button in the bar.
    #if DEBUG
        @State private var highlights = Fixture.requested == .chat && Fixture.at?.hasPrefix("highlights") == true && Fixture.at != "highlights-bar" && Fixture.at?.hasPrefix("highlights-open") != true
    #else
        @State private var highlights = false
    #endif
    @Namespace private var zoom
    /// What goes on in the chat, as the bar and the highlights say it.
    @State private var live = LiveWords()
    /// What to do once the highlights have closed: go to the box, or open a file a reply named.
    @State private var afterHighlights: AfterHighlights?
    /// Bumped to put the keyboard up in the message box.
    @State private var typeNow = 0
    /// How tall the chat's own area is (under the bar, over the keyboard), for a docked card not to outgrow it.
    @State private var visibleHeight: CGFloat = 0

    /// How tall the approval pinned over the box is: what is docked under it gets the rest.
    @State private var pinnedHeight: CGFloat = 0

    /// The ask docked where this chat's box is: the last open one that docks, or the one just allowed while its check plays, as
    /// long as nothing else is open. A newer ask (a run of approvals asks again within the hold) takes the dock at once.
    private func dockedPrompt(in view: ChatView?) -> PromptItem? {
        let open = view?.openPrompts.last(where: docksInPlaceOfBox)
        // An ask that was already open when the swipe was made (waiting under it) doesn't cut the check short; a new one does.
        if let held = allowed, held.thread == nil, !held.named, open == nil || open?.id == held.prompt.id || held.known.contains(open?.id ?? "") { return held.prompt }
        return open
    }

    /// The approval pinned over the message box: the one that waits, or the one just approved while its check plays. None while
    /// another ask has the box's place: it is in the chat then.
    private func pinnedAsk(in view: ChatView?) -> PromptItem? {
        guard dockedPrompt(in: view) == nil else { return nil }
        let open = pinnedApproval(view, waiting: model.sync.state.waiting, slot: slot)
        if let held = allowed, held.thread == nil, held.named, open == nil || open?.id == held.prompt.id || held.known.contains(open?.id ?? "") { return held.prompt }
        return open
    }

    /// A docked ask that was allowed: this chat's own, or (`thread`) one of its threads' questions docked here.
    private struct AllowedDock {
        let prompt: PromptItem
        let thread: ThreadQuestion?
        /// The ids of what was open in this chat when it was allowed.
        var known: Set<String> = []
        /// An approval asked for by name: it was pinned over the box, not in its place.
        var named: Bool { approvalOf(prompt.toolName, prompt.input) != nil }
    }

    var body: some View {
        let chat = model.sync.state.chats.first { $0.slot == slot }
        let view = model.sync.state.views[slot]
        let working = chat?.status == .working
        // A prompt that docks where the message box is, or is pinned over it, isn't drawn in the chat as well.
        let elsewhere = [dockedPrompt(in: view)?.id, pinnedAsk(in: view)?.id]
        // Under Work's page the bar isn't this chat's to fill.
        let barChat = underWork ? nil : chat
        let barTitle: String = underWork ? "" : chat.flatMap(nameOf) ?? "Chat"
        // The threads its messages name by id, drawn as their titles; the chat that started it knows them too.
        let ids = threadIdsOf(model.sync.state.chats, slot: slot, items: [view?.items ?? [], chat?.lead.flatMap { model.sync.state.views[$0]?.items } ?? []])
        TimelineView(.periodic(from: .now, by: 30)) { context in
            let now = Int(context.date.timeIntervalSince1970 * 1000)
            let _ = stallTick
            let items = view.map { drawn.hold.items($0, now: Int(Date().timeIntervalSince1970 * 1000)) } ?? []
            let rows = timeline(items, now: now, working: working, threads: updateThreads(chat), ids: ids).filter { row in
                if case let .prompt(p) = row, elsewhere.contains(p.id) { return false }
                return true
            }
            chatList(rows: rows, now: now)
                // `-fixture chat -at motion` (Debug builds): a scripted turn to watch the chat's motion.
                .motionDemo(model: model, slot: slot, say: demoSay, scrollUp: demoScrollUp, tapPill: demoTapPill)
        }
        .background(theme.ground)
        .chatMotion(flights)
        .modifier(TakesPictures(on: takesPictures, over: $dropping, taken: $dropped))
        .navigationTitle(barTitle)
        .navigationBarBackButtonHidden(underWork)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if let chat = barChat { bar(chat, view: view, changed: changedFiles(view?.items ?? []).count) }
        }
        .modifier(FollowsWords(live: live, words: liveWords(view)))
        .modifier(GrownOutOfBar(shown: $highlights, closed: closedHighlights) { highlightsPage(asleep: chat?.status == .asleep) })
        .environment(\.openURL, OpenURLAction { url in
            if let thread = ThreadLink.slot(of: url) {
                openThread(thread)
                return .handled
            }
            if let path = FileLink.path(of: url) {
                if widthClass == .regular { panel = .changes(focus: path) } else { changes = ChangesRequest(focus: path) }
                return .handled
            }
            return .systemAction
        })
        .environment(\.threadIds, ids)
        .sheet(item: $deck, onDismiss: followThread) { request in
            DeckScreen(id: request.id, row: { deckRow(request.id) }, send: { text in Task { await model.sync.send(slot, text) } })
                .themed()
                .modifier(NamesThreads(ids: ids) { afterSheet = $0; deck = nil })
                .presentationDetents([.large])
                .presentationDragIndicator(.visible)
        }
        .sheet(item: $activity, onDismiss: followThread) { row in
            ActivitySheet(row: row, load: loadDiff).themed()
                .modifier(NamesThreads(ids: ids) { afterSheet = $0; activity = nil })
                .halfOrFullSheet()
        }
        .sheet(isPresented: $settings) {
            ChatSettingsView(slot: slot) { dismiss() }
                .themed()
                .halfOrFullSheet()
        }
        .sheet(isPresented: Binding(get: { decide != nil }, set: { if !$0 { decide = nil } })) {
            if let current = decide {
                DecideSheet(request: $decide, current: current)
                    .themed()
                    .environment(\.threadIds, ids)
                    .presentationDragIndicator(.visible)
            }
        }
        .sheet(item: $running) { request in
            RunCommandSheet(command: request.command) { run(request) }.themed()
        }
        .sheet(item: $changes) { request in
            ChangesSheet(slot: slot, focus: request.focus).themed()
        }
        .sheet(isPresented: $files) {
            filesSheet.themed()
        }
        .sheet(isPresented: $artifacts) {
            ArtifactsSheet(slot: slot).themed()
        }
        .sheet(item: $diff) { request in
            DiffSheet(request: request, load: loadDiff).themed()
        }
        .modifier(PanelBeside(wide: widthClass == .regular, shown: Binding(get: { panel != nil }, set: { if !$0 { panel = nil } })) {
            panelView
                .themed()
                .modifier(NamesThreads(ids: ids, open: openThread))
        })
        .onChange(of: panel != nil) { _, open in panelOpened(open) }
        // A window that turns compact with a panel open (Split View, Slide Over) has no room beside the chat for it: what it
        // showed moves into the sheet a compact window opens it in, and clearing `panel` tells the layout it closed. The sheet
        // is set a turn later: this same change rebuilds what the sheets hang on (see PanelBeside), and a sheet whose item is
        // set in the pass that creates it can be dropped.
        .onChange(of: widthClass) { _, now in
            guard now != .regular, let open = panel else { return }
            panel = nil
            Task { @MainActor in
                switch open {
                case let .changes(focus): changes = ChangesRequest(focus: focus)
                case let .deck(id): deck = DeckRequest(id: id)
                }
            }
        }
        .onDisappear { panelOpened(false) }
        .alert("Couldn't do that", isPresented: Binding(get: { problem != nil }, set: { if !$0 { problem = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(problem ?? "")
        }
        .onAppear {
            #if DEBUG
                // `-turned` shows a phone on its side. `-at highlights-open` (`-open-going`: with Claude at work) opens the highlights after a
                // moment, as a tap would, and closes them again.
                if CommandLine.arguments.contains("-turned") {
                    UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first?.requestGeometryUpdate(.iOS(interfaceOrientations: .landscapeRight))
                }
                if Fixture.at?.hasPrefix("highlights-open") == true {
                    Task { @MainActor in
                        try? await Task.sleep(for: .seconds(2))
                        highlights = true
                        try? await Task.sleep(for: .seconds(2.5 * Motion.slow))
                        closeHighlights(.type)
                    }
                }
                // `-answering`: its thread's question is docked, as a tap on Answer would.
                if CommandLine.arguments.contains("-answering") {
                    Task { @MainActor in
                        try? await Task.sleep(for: .seconds(1))
                        let sync = model.sync.state
                        guard let ask = threadQuestionOf(sync.chats, waiting: sync.waiting, lead: slot) else { return }
                        (answering, answeringId) = (ask.slot, ask.prompt.id)
                    }
                }
                // `-at panel` opens the Changes panel a moment after launch, as a tap would (an iPad's sidebar slides away for it).
                if Fixture.at == "panel" {
                    Task { @MainActor in
                        try? await Task.sleep(for: .seconds(1))
                        panel = .changes(focus: nil)
                    }
                }
            #endif
            // What was typed here (or on its start's page) and not sent is back in the box, with the photos attached
            // and the pastes held above it.
            if draft.isEmpty { draft = model.drafts.load(slot) }
            if photos.isEmpty { photos = model.drafts.photos(slot) }
            if held.isEmpty { held = model.drafts.held(slot) }
            if let chat { model.seen.markSeen(slot, at: chat.activeAt) }
        }
        .modifier(Watched(slot: slot, screen: screen, activeAt: chat?.activeAt))
        .onChange(of: draft) { _, now in model.drafts.save(slot, now) }
        .onChange(of: photos) { _, now in model.drafts.setPhotos(slot, now) }
        .onChange(of: held) { _, now in model.drafts.setHeld(slot, now) }
    }

    private func liveWords(_ view: ChatView?) -> String? {
        pillWords(model.sync.state.chats, slot: slot, view: view, connected: model.looksConnected, now: Int(Date().timeIntervalSince1970 * 1000))
    }

    private func highlightsPage(asleep: Bool) -> some View {
        HighlightsPage(slot: slot, live: live, reply: { closeHighlights($0.map { .ask($0) } ?? .type) }, canReply: !asleep, openFile: { closeHighlights(.file($0)) }, openThread: { closeHighlights(.thread($0)) })
            .themed()
            .environment(model)
            .modifier(ZoomOutOfButton(id: "highlights", namespace: zoom, reduced: Motion.reduced(reduceMotion)))
    }

    private enum AfterHighlights { case type, ask(ThreadAsk), file(String), thread(String) }

    private func closeHighlights(_ then: AfterHighlights) {
        afterHighlights = then
        highlights = false
        // The system says a page has closed only a good while after it is out of sight: the keyboard comes up as it lands.
        if case .type = then {
            Task { @MainActor in
                try? await Task.sleep(for: .milliseconds(420))
                if !highlights { typeNow += 1 }
            }
        }
    }

    /// Goes to what a thread asks: its question docks in the box's place, its merge opens, or the thread itself does.
    private func take(_ ask: ThreadAsk) {
        let sync = model.sync.state
        switch ask.action {
        case .answer:
            // Nothing to dock when its question was just answered elsewhere.
            guard let id = threadQuestionOf(sync.chats, waiting: sync.waiting, lead: slot, only: ask.slot)?.prompt.id else { break }
            (answering, answeringId) = (ask.slot, id)
        case .merge: mergeFor = MergeTarget(id: ask.slot)
        case .look: openThread(ask.slot)
        }
    }

    /// A sheet whose words named a thread has closed: the thread opens, now that nothing stands over the chat.
    private func followThread() {
        guard let thread = afterSheet else { return }
        afterSheet = nil
        openThread(thread)
    }

    private func closedHighlights() {
        guard let then = afterHighlights else { return }
        afterHighlights = nil
        switch then {
        // With a question docked in the box's place there is nothing to type into: it is what the reader came for.
        case .type: typeNow += 1
        case let .ask(ask): take(ask)
        case let .thread(thread): openThread(thread)
        case let .file(path): if widthClass == .regular { panel = .changes(focus: path) } else { changes = ChangesRequest(focus: path) }
        }
    }

    /// The panel beside the chat: its Changes, or the deck. Its own view when the panel is set again (a different file or deck)
    /// while open, so it shows the new one.
    @ViewBuilder
    private var panelView: some View {
        Group {
            switch panel {
            case let .changes(focus):
                ChangesSheet(slot: slot, focus: focus, close: { panel = nil })
            case let .deck(id):
                DeckScreen(id: id, row: { deckRow(id) }, send: { text in Task { await model.sync.send(slot, text) } }, close: { panel = nil })
            case nil:
                EmptyView()
            }
        }
        .id(String(describing: panel))
    }

    /// What sits over the message box: a coordinator's suggestion and its threads, then the docked question — or the box
    /// itself. Its own method because the whole inset was one expression too big for the type-checker.
    @ViewBuilder
    private func overTheBox() -> some View {
        let chat = model.sync.state.chats.first { $0.slot == slot }
        let view = model.sync.state.views[slot]
        let working = chat?.status == .working
        let docked = dockedPrompt(in: view)
        let pinned = pinnedAsk(in: view)
        // A thread's question docks only once Answer was pressed on its card; until then the card says who asks and what. A Mac that
        // sends no cards docks it at once, as it always did.
        let threadAsk: ThreadQuestion? = docked == nil
            ? allowed?.thread ?? (threadPillsShown
                ? answering.flatMap { threadQuestionOf(model.sync.state.chats, waiting: model.sync.state.waiting, lead: slot, only: $0) }.flatMap { $0.prompt.id == answeringId ? $0 : nil }
                : threadQuestionOf(model.sync.state.chats, waiting: model.sync.state.waiting, lead: slot))
            : nil
        let now = Int(Date().timeIntervalSince1970 * 1000)
        let sync = model.sync.state
        // What needs you, as cards over the box (none while a prompt is open there, or a question is being answered).
        let asks = docked == nil && threadAsk == nil && threadPillsShown ? threadAsksOf(sync.chats, lead: slot, now: now, workingSince: sync.workingSince, waiting: sync.waiting) : []
        VStack(alignment: .leading, spacing: 0) {
            // What a coordinator suggests stays over whatever holds the box.
            SuggestedCard(slot: slot)
            // The one thing that needs you, or the few, stacked: a question, a merge, a thread that stopped on an error.
            if !asks.isEmpty {
                ThreadAskStack(asks: asks) { take($0) }
                // The deck as a whole comes up from the box and settles; goes back down into it. Reduce Motion: a cross-fade.
                .transition(reduceMotion ? .opacity : .asymmetric(insertion: .move(edge: .bottom).combined(with: .opacity).combined(with: .scale(scale: 0.97, anchor: .bottom)), removal: .move(edge: .bottom).combined(with: .opacity)))
            }
            // The checklist: one quiet line across the full width, over the box.
            if docked == nil, threadAsk == nil, chat?.status != .asleep {
                PlanCard(todos: view?.todos ?? [])
                    .transition(.slides(from: .bottom))
                    .animation(ThreadsMotion.plan(reduced: reduceMotion), value: planOf(view?.todos ?? []).shows)
            }
            // An approval waits over the box, which stays: it can be written in while the approval waits.
            if let pinned {
                pinnedCard(pinned, view: view, folded: threadAsk != nil)
                    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { pinnedHeight = $0 }
                    .id(pinned.id)
                    .transition(.slides(from: .bottom))
            }
            Group {
                if let docked {
                    DecisionDock(item: docked, limit: dockLimit, answer: { allow, answers, message in
                        await answerKeeping(AllowedDock(prompt: docked, thread: nil, known: Set(view?.openPrompts.map(\.id) ?? [])), allow: allow, answers: answers, message: message)
                    }, details: {
                        decide = DecideRequest(slot: slot, requestId: docked.id)
                    })
                    .id(docked.id)
                    .transition(.slides(from: .bottom))
                } else if let threadAsk {
                    DecisionDock(item: threadAsk.prompt, limit: dockLimit.map { max(120, $0 - (pinned == nil ? 0 : pinnedHeight)) }, answer: { allow, answers, message in
                        await answerKeeping(AllowedDock(prompt: threadAsk.prompt, thread: threadAsk), allow: allow, answers: answers, message: message)
                    }, details: {
                        decide = DecideRequest(slot: threadAsk.slot, requestId: threadAsk.prompt.id)
                    }, from: (title: threadAsk.title, open: { openThread(threadAsk.slot) }))
                    .id("\(threadAsk.slot):\(threadAsk.prompt.id)")
                    .transition(.slides(from: .bottom))
                } else if chat?.status == .asleep {
                    WakeBar(slot: slot)
                        .transition(.opacity)
                } else {
                    VStack(spacing: 0) {
                        // Paused after its cap of automatic turns: Continue sends its threads' notes (writing to it does too).
                        if let line = autoPausedLine(chat, features: pausable) {
                            AutoPausedBar(slot: slot, text: line)
                                .transition(.opacity)
                        }
                        Composer(text: $draft, working: working, canRun: canRun, photos: canPhoto ? $photos : nil, held: $held, files: codeFiles, send: send, stop: stop, trailing: 12, typeNow: typeNow,
                                 dropping: dropping, dropped: $dropped)
                            .onAppear { boxShown = true }
                            .onDisappear { boxShown = false }
                    }
                    .animation(.calm(.smooth(duration: 0.3)), value: planOf(view?.todos ?? []).shows)
                    .transition(.opacity)
                }
            }
            .animation(.calm(.smooth(duration: 0.35)), value: docked?.id ?? threadAsk?.prompt.id)
            .frame(maxWidth: .infinity)
        }
        .withinTheWidth()
        .frame(maxWidth: 760)
        .animation(ThreadsMotion.card(reduced: reduceMotion), value: asks.map(\.id))
        .animation(.calm(.smooth(duration: 0.35)), value: pinned?.id)
        .onChange(of: model.sync.state.waiting.map(\.requestId)) {
            // Answered (here, or on the Mac): that very question is gone, so the box comes back and the card with it. A second
            // question of the same thread is a card of its own again, not docked on its own.
            if let id = answeringId, !model.sync.state.waiting.contains(where: { $0.requestId == id }) {
                answering = nil
                answeringId = nil
            }
        }
        .sheet(item: $mergeFor) { thread in
            ReadyToMergeSheet(slot: thread.id)
                .themed()
                .environment(model)
        }
    }

    /// `folded`: one of its threads' questions is being answered in the box's place, so the approval keeps to one line meanwhile.
    private func pinnedCard(_ item: PromptItem, view: ChatView?, folded: Bool) -> some View {
        // The box is under it, so it leaves the box's height free as well.
        DecisionDock(item: item, limit: dockLimit.map { max(120, $0 - 64) }, answer: { allow, answers, message in
            await answerKeeping(AllowedDock(prompt: item, thread: nil, known: Set(view?.openPrompts.map(\.id) ?? [])), allow: allow, answers: answers, message: message)
        }, details: {
            decide = DecideRequest(slot: slot, requestId: item.id)
        }, folded: folded)
    }

    /// The tallest a docked card may be: the chat's own area less a strip of it, and never more than the area (see `dockLimit`): past
    /// that it scrolls inside itself.
    private var dockLimit: CGFloat? {
        LanternView.dockLimit(visibleHeight: Double(visibleHeight)).map { CGFloat($0) }
    }

    /// Whether the Mac sends progress, stories and merge sheets (a fixture has no Mac, so it says yes).
    private var threadPillsShown: Bool {
        #if DEBUG
            if Fixture.requested != nil { return true }
        #endif
        return model.sync.hasThreadExperience
    }

    /// What a thread's story header needs: nil for a chat that isn't a thread, or from a Mac that doesn't send stories.
    private func storyContext(_ chat: RemoteChat?) -> (refresh: String, parent: String?)? {
        guard threadPillsShown, let chat, chat.lead != nil, chat.lead != chat.slot else { return nil }
        let parent = threadParentOf(model.sync.state.chats, slot: slot)?.title
        return ("\(chat.activeAt)-\(chat.status)-\(chat.progress?.done ?? -1)-\(chat.readyToMerge == true)", parent)
    }

    /// A thread with a long conversation shows its header first and keeps the raw work folded: the last few rows only, until
    /// "Show the raw work" is tapped. Never while something waits on you in it.
    private func foldedRows(_ rows: [TimelineRow], chat: RemoteChat?) -> [TimelineRow] {
        guard !rawShown, storyContext(chat) != nil, rows.count > 24 else { return rows }
        if rows.contains(where: { if case .prompt = $0 { return true } else { return false } }) { return rows }
        return Array(rows.suffix(6))
    }

    /// The chat's own list: the rows, the "load earlier" button, the catching-up and working lines — and the message box
    /// under them. Its own method because the whole chain was one expression too big for the type-checker.
    @ViewBuilder
    private func chatList(rows: [TimelineRow], now: Int) -> some View {
        let view = model.sync.state.views[slot]
        let chat = model.sync.state.chats.first { $0.slot == slot }
        let working = chat?.status == .working
        let reduce = Motion.reduced(reduceMotion)
        let plan = drawn.plan(rows)
        let acts = actions(rows)
        // While a reply streams (its cursor shows Claude is there) the "Working" line steps aside, as a typing dot gives way to the words.
        let replying = rows.last.map { if case let .assistant(a, _) = $0 { a.streaming } else { false } } ?? false
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                if let story = storyContext(chat) {
                    ThreadStoryHeader(slot: slot, refresh: story.refresh, parentTitle: story.parent, back: toParent ?? { dismiss() })
                }
                if let view, view.hidden > 0 {
                    let fetching = model.sync.loadingEarlier.contains(slot)
                    Button { earlier() } label: {
                        HStack(spacing: 8) {
                            if fetching { ProgressView().controlSize(.small).tint(theme.muted) }
                            Text(fetching ? "Loading earlier messages…" : "Load earlier messages")
                        }
                    }
                    .font(.lantern(.footnote).weight(.semibold))
                    .foregroundStyle(fetching ? theme.muted : theme.ink2)
                    .disabled(fetching)
                    .frame(maxWidth: .infinity)
                }
                // A message still to go is in the chat before the chat itself is: what went wrong is a line above it.
                if view?.loaded != true, let why = view?.loadError, !rows.isEmpty {
                    LoadTrouble(why: why) { model.sync.retryLoad(slot) }
                }
                let shownRows = foldedRows(rows, chat: chat)
                if shownRows.count < rows.count {
                    Button { rawShown = true } label: {
                        Text("Show the raw work · \(rows.count - shownRows.count) earlier")
                            .font(.lantern(.footnote).weight(.semibold))
                            .foregroundStyle(theme.ink2)
                            .frame(maxWidth: .infinity)
                            .frame(height: 38)
                            .background(theme.raised, in: Capsule())
                    }
                    .buttonStyle(.plain)
                }
                ForEach(shownRows) { row in
                    let flying = flights.flies(row.id)
                    TimelineRowView(row: row, actions: acts, now: now, flying: flying)
                        .id(row.id)
                        .transition(Motion.transition(for: row, flying: flying, reduce: reduce))
                }
                // What the Mac has that this phone hasn't drawn yet is on its way (the whole chat waiting shows the spinner).
                if (model.sync.catchingUp[slot] != nil || drawn.hold.holding), !rows.isEmpty {
                    CatchingUpLine()
                        .transition(.opacity)
                }
                if working, !replying {
                    WorkingLine(since: model.sync.state.workingSince[slot], now: now)
                        .transition(reduce ? .opacity : .arriving(Lift(y: 6), leaving: .identity))
                }
            }
            .withinTheWidth()
            .modifier(PulledAside())
            .padding(.horizontal, 16)
            .padding(.top, 8)
            .padding(.bottom, 16)
            .background(ScrollFinder { foot.scroll = $0 })
            .frame(maxWidth: 760)
            .frame(maxWidth: .infinity)
            // A row or two coming or going (or one changing shape) comes in with the arrival spring, the rows around it moving with
            // it; a page of history, or the whole chat once its pages are in, just is (animating those flashed).
            .animation(plan.animate ? Motion.arrival(reduce: reduce) : nil, value: plan.token)
            .animation(Motion.arrival(reduce: reduce), value: working)
        }
        .pullsForTimes()
        .scrollPosition($position)
        .defaultScrollAnchor(.bottom)
        .defaultScrollAnchor(.bottom, for: .sizeChanges)
        .scrollDismissesKeyboard(.interactively)
        // A tap anywhere in the chat puts the keyboard away (what the tap lands on still gets it).
        .simultaneousGesture(TapGesture().onEnded { putKeyboardAway() })
        .followsFoot($position, tracker: foot, plan: plan)
        .flightWatch(flights, plan: plan, rows: rows)
        // Only while there is no row to draw it over, and laid out in the room above the box, its cards and the keyboard.
        .overlay { if rows.isEmpty { loading(view, held: drawn.hold.holding && drawn.nothing) } }
        // Never `safeAreaBar` here (see BarBackdrop).
        .safeAreaInset(edge: .bottom, spacing: 0) {
            overTheBox()
                .background { BarBackdrop() }
                .measuring(foot)
        }
        .overlay(alignment: .top) { TopBarBackdrop() }
        // The room the chat has, measured outside the inset: a docked card may take all of it but a strip of the chat.
        .measuringRoom { visibleHeight = $0 }
        .jumpToLatest(foot) {
            // Pins the reader at once and glides, so it lands on the real foot of a reply still streaming and keeps following it.
            foot.jumped($position, reduce: reduce, holding: model.sync)
        }
        .task(id: view?.items.count) {
            // Pages that stop coming are drawn after a while (PageHold.stallMs): look again then.
            guard view?.resetting == true else { return }
            try? await Task.sleep(for: .milliseconds(PageHold.stallMs))
            stallTick += 1
        }
        .task(id: view?.loaded) {
            // The rows are laid out lazily, so the foot is only known once they have been: settle there after the first pass.
            try? await Task.sleep(for: .milliseconds(60))
            position.scrollTo(edge: .bottom)
        }
    }

    private var canArtifacts: Bool {
        #if DEBUG
            if Fixture.requested != nil { return true }
        #endif
        return model.sync.has("artifacts")
    }

    /// What the paused bar asks of the Mac: a fixture has no Mac, so it names the feature itself.
    private var pausable: Set<String> {
        #if DEBUG
            if Fixture.requested != nil { return ["autoturns"] }
        #endif
        return Set(model.sync.features)
    }

    private var canFiles: Bool {
        #if DEBUG
            if Fixture.requested != nil { return true }
        #endif
        return model.sync.has("files")
    }

    @ViewBuilder private var filesSheet: some View {
        let quote: (String) -> Void = { code in draft = draft.isEmpty ? code + "\n\n" : draft + "\n\n" + code + "\n\n" }
        #if DEBUG
            if Fixture.requested == .files, Fixture.at == "file" {
                FilesSheet(slot: slot, quote: quote, startQuery: "Row", startPath: ["apple/Lantern/Home/ChatRow.swift"], startPicked: 11 ... 15)
            } else if Fixture.requested == .files {
                FilesSheet(slot: slot, quote: quote, startQuery: "Home")
            } else {
                FilesSheet(slot: slot, quote: quote)
            }
        #else
            FilesSheet(slot: slot, quote: quote)
        #endif
    }

    /// The chat's bar: the inbox, the chat itself (which opens its highlights), Changes, and More.
    @ToolbarContentBuilder
    private func bar(_ chat: RemoteChat, view: ChatView?, changed count: Int) -> some ToolbarContent {
        // The other chats that need you or are working, a tap away.
        ToolbarItem(placement: .topBarLeading) {
            InboxButton(slot: slot, switchTo: switchTo)
        }
        ToolbarItem(placement: .principal) {
            // At rest its second line is the project, and what it runs on when that isn't the default. A coordinator is called by its
            // project already, so there it is how many threads it has open: "3 threads".
            let open = chat.coordinator == true ? model.sync.state.chats.filter { $0.lead == slot && $0.slot != slot && $0.resolved != true }.count : 0
            let threads = open > 0 ? "\(open) \(open == 1 ? "thread" : "threads")" : nil
            let under = [chat.coordinator == true ? nil : chat.project, threads, settingsLine(chat: chat, controls: nil, switching: nil)].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
            let sync = model.sync.state
            let mark = chatMarkOf(sync.chats, slot: slot, view: view, waiting: sync.waiting, connected: model.looksConnected, now: Int(Date().timeIntervalSince1970 * 1000))
            ChatTitleButton(title: nameOf(chat) ?? "Chat", mark: mark, live: live.shown, resting: under) { highlights = true }
                .matchedTransitionSource(id: "highlights", in: zoom)
        }
        let threads = threadsState
        // On a phone, a chat with threads has them where Changes is otherwise, which is then first in More: a third button would
        // leave the title too little room.
        let changesInMore = threads != nil && widthClass != .regular
        if !changesInMore {
            ToolbarItem(placement: .topBarTrailing) {
                Button {
                    openChanges()
                } label: {
                    Image(systemName: "plus.forwardslash.minus")
                }
                .accessibilityLabel(count == 0 ? "Changes" : "Changes, \(count) file\(count == 1 ? "" : "s")")
            }
        }
        if let threads {
            ToolbarItem(placement: .topBarTrailing) {
                ThreadsButton(state: threads, open: openThreads)
            }
            // On the bar's item, not the picture in it: the page then grows from the button's glass, where it is on the screen.
            .matchedTransitionSource(id: ThreadsPage.source(slot), in: threadsZoom ?? zoom)
        }
        ToolbarItem(placement: .topBarTrailing) {
            Menu {
                if changesInMore {
                    Button(count == 0 ? "Changes" : "Changes · \(count) file\(count == 1 ? "" : "s")", systemImage: "plus.forwardslash.minus") { openChanges() }
                }
                if canFiles {
                    Button("Files", systemImage: "doc.text.magnifyingglass") { files = true }
                }
                if canArtifacts {
                    Button("Artifacts", systemImage: "square.on.square") { artifacts = true }
                }
                Button("Chat settings", systemImage: "slider.horizontal.3") { settings = true }
            } label: {
                Image(systemName: "ellipsis")
            }
            .accessibilityLabel("More")
        }
    }

    /// How this chat's threads stand, for their button: nil for a chat with none (and no chats beside it).
    private var threadsState: ThreadsButtonState? {
        let s = model.sync.state
        let now = Int(Date().timeIntervalSince1970 * 1000)
        return threadsButtonOf(threads: threadsOf(s.chats, lead: slot, now: now, workingSince: s.workingSince),
                               others: otherChatsOf(s.chats, coordinator: slot, now: now, workingSince: s.workingSince))
    }

    @ViewBuilder
    private func loading(_ view: ChatView?, held: Bool) -> some View {
        if view?.loaded != true || held {
            if let why = view?.loadError {
                // With the keyboard up over a card there is no room for the page: the line says the same.
                ViewThatFits(in: .vertical) {
                    ContentUnavailableView {
                        Label("Couldn't load this chat", systemImage: "exclamationmark.bubble")
                    } description: {
                        Text(why)
                    } actions: {
                        Button("Try again") { model.sync.retryLoad(slot) }
                    }
                    .fixedSize(horizontal: false, vertical: true)
                    LoadTrouble(why: why) { model.sync.retryLoad(slot) }
                        .padding(.horizontal, 16)
                }
            } else {
                ProgressView().tint(theme.muted)
            }
        }
    }

    /// The names of a coordinator's threads, which its updates are drawn with; nil for any other chat.
    private func updateThreads(_ chat: RemoteChat?) -> [String]? {
        guard chat?.coordinator == true else { return nil }
        return model.sync.state.chats.filter { $0.lead == slot && $0.slot != slot }.compactMap(\.title)
    }

    private func actions(_ rows: [TimelineRow]) -> ChatActions {
        var a = ChatActions()
        a.slot = slot
        a.send = { text in Task { await model.sync.send(slot, text) } }
        a.answer = { requestId, allow, answers in
            await answerThread(slot, requestId, allow: allow, answers: answers, message: nil)
        }
        a.activity = { activity = $0 }
        // A Started or report card opens its thread, found by its name among this chat's threads.
        a.thread = { name in
            if let t = model.sync.state.chats.first(where: { $0.lead == slot && $0.slot != slot && $0.title == name }) { openThread(t.slot) }
        }
        a.deck = { if widthClass == .regular { panel = .deck(id: $0.id) } else { deck = DeckRequest(id: $0.id) } }
        a.decide = { decide = DecideRequest(slot: slot, requestId: $0) }
        a.files = { diff = DiffRequest(files: $0) }
        a.changes = { openChanges() }
        if let startNew { a.newChat = { startNew(model.sync.state.chats.first { $0.slot == slot }?.project) } }
        a.retry = { id in Task { await model.sync.retry(slot, itemId: id) } }
        a.photos = { id in Task { await model.sync.loadPictures(slot, itemId: id) } }
        a.tiles = { model.sync.photoTiles($0) }
        a.shell.stop = { id in Task { do { try await model.sync.shellStop(slot, id: id) } catch { problem = error.localizedDescription } } }
        a.shell.input = { id, text in Task { do { try await model.sync.shellInput(slot, id: id, text) } catch { problem = error.localizedDescription } } }
        // Read and sent by the person, never for them: the output is whatever the command printed, secrets included.
        a.shell.tell = { text in draft = draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? text : draft + "\n\n" + text }
        // Only the last turn's failure can be tried again: it sends that turn's message once more.
        if case let .turn(t) = rows.last, t.isError, !t.stopped,
           case let .user(u)? = rows.last(where: { $0.kind == .user }) {
            a.retryTurn = { Task { await model.sync.send(slot, u.text) } }
        }
        return a
    }

    /// This chat's Changes: beside it on an iPad, else in a sheet.
    private func openChanges() {
        if widthClass == .regular { panel = .changes(focus: nil) } else { changes = ChangesRequest() }
    }

    /// The deck with this id as the chat has it now: its marks once sent, and answers to questions about its cards.
    private func deckRow(_ id: String) -> DeckRow? {
        let items = model.sync.state.views[slot]?.items ?? []
        for row in timeline(items) {
            if case let .deck(d) = row, d.id == id { return d }
        }
        return nil
    }

    /// Answers a docked ask. One swiped to allow is sent at once, but its card stays up for `answerHold` from the swipe (the check
    /// closing, and a beat) however soon the Mac's list drops it; an answer that didn't go gives the card back at once. Anything
    /// else (a denial, a question's answers) leaves as the list says.
    private func answerKeeping(_ held: AllowedDock, allow: Bool, answers: [(String, String)]?, message: String?) async -> Bool {
        let of = held.thread?.slot ?? slot
        guard allow, answers == nil, message == nil else {
            return await answerThread(of, held.prompt.id, allow: allow, answers: answers, message: message)
        }
        allowed = held
        let hold = answerHold(reduceMotion: reduceMotion)
        allowedTimer?.cancel()
        let timer = Task {
            try? await Task.sleep(for: hold)
            if !Task.isCancelled { allowed = nil }
        }
        allowedTimer = timer
        let sent = await answerThread(of, held.prompt.id, allow: allow, answers: answers, message: message)
        if !sent {
            timer.cancel()
            if allowed?.prompt.id == held.prompt.id { allowed = nil }
        }
        return sent
    }

    /// Answers a docked prompt of chat `of`: this chat's own, or one of its threads' questions docked here.
    private func answerThread(_ of: String, _ requestId: String, allow: Bool, answers: [(String, String)]?, message: String?) async -> Bool {
        #if DEBUG
            if Fixture.requested != nil {
                // The fixture's Mac stops listing an ask as soon as it has the answer, as the real one does: well before a
                // swipe's check has played.
                try? await Task.sleep(for: .milliseconds(120))
                if var v = model.sync.state.views[of] {
                    v.items = v.items.map { item in
                        guard case var .prompt(p) = item, p.id == requestId else { return item }
                        p.state = allow ? .allowed : .denied
                        return .prompt(p)
                    }
                    model.sync.pretend(v, for: of)
                }
                model.sync.apply(.waiting(model.sync.state.waiting.filter { $0.requestId != requestId }, observed: [:]))
                return true
            }
        #endif
        do {
            try await model.sync.answer(of, requestId: requestId, allow: allow, answers: answers, message: message)
            return true
        } catch {
            problem = error.localizedDescription
            return false
        }
    }

    private func loadDiff(_ path: String) async throws -> String {
        #if DEBUG
            if Fixture.requested != nil { return Fixture.sampleDiff }
        #endif
        return try await model.sync.diff(slot, path: path)
    }

    /// Whether pictures can be let go over the chat now: its box is there, and has room for one more.
    private var takesPictures: Bool { canPhoto && boxShown && photoRoom(attached: photos.count) > 0 }

    /// Whether this Mac takes photos with a message.
    private var canPhoto: Bool {
        #if DEBUG
            if Fixture.requested != nil { return true }
        #endif
        return model.sync.has("images")
    }

    /// The chat's files for Add code, from a Mac that sends them.
    private var codeFiles: CodeFiles? {
        #if DEBUG
            if Fixture.requested != nil { return Fixture.codeFiles }
        #endif
        guard model.sync.has("files") else { return nil }
        let sync = model.sync, slot = slot
        return CodeFiles(find: { try await sync.fileFind(slot, $0) }, read: { try await sync.fileRead(slot, $0) })
    }

    /// Whether this Mac runs commands typed after "!".
    private var canRun: Bool {
        #if DEBUG
            if Fixture.requested != nil { return true }
        #endif
        return model.sync.has("shell")
    }

    /// The motion demo (Debug builds) types a message and sends it the way the send button does.
    private func demoSay(_ text: String) {
        draft = text
        send(asCommand: false)
    }

    /// The motion demo (`-at motion-jump`) taps the "New message" pill, as the button's own action does.
    private func demoTapPill() {
        foot.jumped($position, reduce: Motion.reduced(reduceMotion), holding: model.sync)
    }

    /// The motion demo scrolls to the top as a reader who left the foot would.
    private func demoScrollUp() {
        // `-at motion-flick`: a small flick up (50 pt, inside the slack) with nothing told to the tracker, as a finger would do it.
        #if DEBUG
            if Fixture.at == "motion-flick" || Fixture.at == "motion-jump" {
                position.scrollTo(y: foot.offsetY - 50)
                return
            }
            // `-at motion-widget-up`: far enough up to have left the foot, near enough that what arrives there is in view.
            if Fixture.at == "motion-widget-up" {
                foot.scroll?.contentOffset.y -= 110
                foot.readerLeft()
                return
            }
        #endif
        position.scrollTo(edge: .top)
        foot.readerLeft()
    }

    private func send(asCommand: Bool) {
        if asCommand {
            Task { await runCommand(commandTyped(commandOf(draft)).trimmingCharacters(in: .whitespaces)) }
            return
        }
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        let images = photos
        guard !text.isEmpty || !images.isEmpty else { return }
        // The message gets its own id so the chat knows which row is it before the row is there: a short plain one flies in
        // from the box (ChatMotion.swift); the chat goes to the foot when its row arrives. One with code comes in as its row does.
        let cid = "m-\(String(Int(Date().timeIntervalSince1970 * 1000), radix: 36))-\(UUID().uuidString.prefix(5).lowercased())"
        let reduce = Motion.reduced(reduceMotion)
        _ = flights.begin(row: "u-local-\(cid)", text: text, flies: images.isEmpty && !isLongMessage(text) && messageParts(text) == [.prose(text)], reduce: reduce)
        withAnimation(Motion.clearing(reduce: reduce)) {
            draft = ""
            photos = []
        }
        Task { await model.sync.send(slot, text, images: images, clientId: cid) }
    }

    /// A command typed in the terminal: refused if it holds a character that can't be seen (it can't be read back to be
    /// approved), then Face ID, then shown back to be run by a swipe. The box keeps what was typed until it ran.
    private func runCommand(_ command: String) async {
        guard !command.isEmpty else { return }
        if hasHiddenChars(command) {
            problem = "That command has a character that can't be seen (pasted text sometimes brings one), so it wasn't run. Type it in yourself."
            return
        }
        #if DEBUG
            if Fixture.requested != nil {
                running = RunRequest(command: command)
                return
            }
        #endif
        let check = await checkOwner("Run a command on your Mac")
        if let why = ownerCheckProblem(check) { problem = why }
        guard check == .ok else { return }
        running = RunRequest(command: command)
    }

    private func run(_ request: RunRequest) {
        let typed = draft
        Task {
            #if DEBUG
                if Fixture.requested != nil { return }
            #endif
            do {
                _ = try await model.sync.shellRun(slot, request.command)
                if draft == typed { draft = "" }
            } catch {
                problem = error.localizedDescription
            }
        }
    }

    private func stop() {
        Task {
            do { try await model.sync.interrupt(slot) } catch { problem = error.localizedDescription }
        }
    }

    private func earlier() {
        Task {
            do { try await model.sync.loadEarlier(slot) } catch { problem = error.localizedDescription }
        }
    }
}

/// A command waiting for its swipe.
struct RunRequest: Identifiable {
    let command: String
    let id = UUID()
}

/// The Changes sheet, and a file a link named to open first.
struct ChangesRequest: Identifiable {
    var focus: String?
    var id: String { focus ?? "" }
}

extension StepsRow: @retroactive Identifiable {
    public var id: String { key }
}

extension View {
    /// Never wider than it is offered, whatever is in it. One row that asks for more would otherwise take the whole page with
    /// it, everything cut off at both edges; held here, what is too wide runs off to the right and only that is cut.
    /// (With both a least and a most, a frame takes the width it is offered; `maxWidth` alone grows with what it holds.)
    func withinTheWidth() -> some View {
        frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
    }
}

/// While Claude works: a breathing dot, and for how long.
private struct WorkingLine: View {
    let since: Int?
    let now: Int
    @Environment(\.theme) private var theme

    var body: some View {
        HStack(spacing: 8) {
            WorkingDot(color: theme.working)
            Text(since.map { "Working · \(ago($0, now: now))" } ?? "Working")
                .font(.lantern(.footnote))
                .foregroundStyle(theme.muted)
        }
        .padding(.top, 2)
    }
}

private func putKeyboardAway() {
    // A double-tap that selects words in a message is a tap too: it mustn't take away the selection it just made.
    if ChatTextView.tapIsOnSelection { return }
    UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
}

/// The chat didn't load, in a line of its own: where there are messages to go above, or no room for the page that says it.
private struct LoadTrouble: View {
    let why: String
    let retry: () -> Void
    @Environment(\.theme) private var theme

    var body: some View {
        VStack(spacing: 2) {
            Text("Couldn't load this chat")
                .font(.lantern(.footnote).weight(.semibold))
                .foregroundStyle(theme.ink2)
            Text(why)
                .font(.lantern(.footnote))
                .foregroundStyle(theme.muted)
            Button("Try again", action: retry)
                .font(.lantern(.footnote).weight(.semibold))
                .foregroundStyle(theme.accentInk)
                .frame(minHeight: 44)
        }
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .contain)
    }
}

/// At the chat's foot while the Mac sends what this phone missed, so a chat that is behind doesn't look stuck. A quick catch-up
/// (most are) is over before it shows, so opening a chat doesn't flicker.
private struct CatchingUpLine: View {
    @Environment(\.theme) private var theme
    @State private var shown = false

    var body: some View {
        Group {
            if shown {
                HStack(spacing: 8) {
                    ProgressView().controlSize(.small).tint(theme.muted)
                    Text("Getting the latest from your Mac…")
                        .font(.lantern(.footnote))
                        .foregroundStyle(theme.muted)
                }
                .padding(.top, 2)
                .accessibilityElement(children: .combine)
                .transition(.opacity)
            }
        }
        .task {
            try? await Task.sleep(for: .milliseconds(400))
            withAnimation(.calm(.smooth(duration: 0.25))) { shown = true }
        }
    }
}

/// Over the message box while a chat is paused after its cap of automatic turns (30 in a row, with nothing from the user): what
/// happened, and Continue, which has the Mac count again and send the threads' notes that waited, once and in order.
struct AutoPausedBar: View {
    let slot: String
    let text: String
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @State private var going = false
    @State private var problem: String?

    var body: some View {
        HStack(spacing: 10) {
            Text(problem ?? text)
                .font(.lantern(.callout))
                .foregroundStyle(problem == nil ? theme.ink2 : theme.del)
                .frame(maxWidth: .infinity, alignment: .leading)
            Button {
                going = true
                problem = nil
                Task {
                    do { try await model.sync.continueAutoTurns(slot) } catch { problem = continueProblem(error) }
                    going = false
                }
            } label: {
                Text("Continue").font(.lantern(.body).weight(.semibold))
            }
            .buttonStyle(.glassProminent)
            .tint(theme.accent)
            .foregroundStyle(theme.onAccent)
            .disabled(going)
        }
        .padding(12)
        .glassEffect(theme.overChat, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
        .padding(.horizontal, 12)
        .padding(.bottom, 8)
    }
}

/// In place of the message box while a chat is asleep (the Mac let its agent go to save memory): what that means, and a button
/// that wakes it. "Waking…" holds until the chat is awake, or the wait runs out and the button comes back.
struct WakeBar: View {
    let slot: String
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @State private var since: Int?
    @State private var problem: String?

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { context in
            let now = Int(context.date.timeIntervalSince1970 * 1000)
            let waking = isWaking(since: since, asleep: true, now: now)
            VStack(alignment: .leading, spacing: 10) {
                Text(problem ?? "This chat is asleep to save memory. It picks up where it left off.")
                    .font(.lantern(.callout))
                    .foregroundStyle(problem == nil ? theme.ink2 : theme.del)
                    .padding(.horizontal, 6)
                Button {
                    wake(now: now)
                } label: {
                    HStack(spacing: 8) {
                        if waking { ProgressView().tint(theme.onAccent) }
                        Text(wakeLabel(waking: waking)).font(.lantern(.body).weight(.semibold))
                    }
                    .frame(maxWidth: .infinity, minHeight: 30)
                }
                .buttonStyle(.glassProminent)
                .tint(theme.accent)
                .foregroundStyle(theme.onAccent)
                .disabled(waking || !connected)
                .sensoryFeedback(.impact(weight: .light), trigger: since)
            }
            .padding(12)
            .glassEffect(theme.overChat, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
            .padding(.horizontal, 12)
            .padding(.bottom, 8)
        }
    }

    private var connected: Bool {
        #if DEBUG
            if Fixture.requested != nil { return true }
        #endif
        if case .connected = model.state { return true }
        return false
    }

    private func wake(now: Int) {
        since = now
        problem = nil
        Task {
            do {
                try await model.sync.wake(slot)
            } catch {
                since = nil
                problem = error.localizedDescription
            }
        }
    }
}

/// The panel beside the chat, on a window wide enough to have room for one.
///
/// Not an `.inspector`, on a phone or on an iPad: its mere presence puts the whole chat inside a second split view controller,
/// in the navigation stack, in the split view's detail column, in the tab bar controller, and those containers keep laying each
/// other out for good: on an iPad every chat opened to a white screen with the main thread spinning in layout. A plain stack
/// beside the chat has no such container. (A phone never shows this panel: it opens Changes in its own sheet.)
private struct PanelBeside<Panel: View>: ViewModifier {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let wide: Bool
    @Binding var shown: Bool
    let panel: () -> Panel

    init(wide: Bool, shown: Binding<Bool>, @ViewBuilder panel: @escaping () -> Panel) {
        self.wide = wide
        _shown = shown
        self.panel = panel
    }

    /// How wide the chat's own column is, measured outside the panel's inset (0 until measured).
    @State private var room: CGFloat = 0
    /// The panel has been open long enough for the sidebar that was to slide away (see `hidesSidebar`) to have gone.
    @State private var settled = false
    @State private var settle: Task<Void, Never>?

    /// The panel stands beside the chat only where the chat keeps a readable column next to it: the room it has, once any sidebar that is
    /// about to slide away has gone, less the panel is at least `PanelSize.chatMinimum`. Else (Lantern beside another app, or the
    /// sidebar brought back over a panel) it opens in a sheet, and is beside again when the room returns.
    private var beside: Bool {
        let window = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.windows.first { $0.isKeyWindow }?.bounds.width }.first ?? 0
        return panelFitsBeside(room: panelRoom(measured: Double(room), window: Double(window), settling: shown && !settled))
    }

    @ViewBuilder
    func body(content: Content) -> some View {
        if wide {
            // The chat keeps its identity and is handed one fixed width (a stack beside it would ask it for its ideal size
            // several times over, and a long chat laid out that way never finished): it is inset, and the panel lies in the room left.
            content
                .padding(.trailing, shown && beside ? PanelSize.width : 0)
                .overlay(alignment: .trailing) {
                    if shown && beside {
                        HStack(spacing: 0) {
                            Divider()
                            panel().frame(width: PanelSize.width - 1)
                        }
                        .frame(maxHeight: .infinity)
                        .transition(.move(edge: .trailing))
                    }
                }
                .animation(reduceMotion ? nil : .smooth(duration: 0.3), value: shown)
                .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { room = $0 }
                .onChange(of: shown) { _, open in
                    settle?.cancel()
                    settled = false
                    guard open else { return }
                    // The sidebar's slide takes about 0.3 s: after it, the column measured is the room, whatever happens to the sidebar.
                    // (Until then `shown && !settled` holds from the very first pass that sees the panel open.)
                    settle = Task {
                        try? await Task.sleep(for: .milliseconds(600))
                        if !Task.isCancelled { settled = true }
                    }
                }
                .sheet(isPresented: Binding(get: { shown && !beside }, set: { if !$0 { shown = false } })) {
                    panel().presentationDetents([.large])
                }
        } else {
            content
        }
    }
}

/// The chat's drawing between redraws: the page hold, and the rows drawn last time (so only a new row or two glides in).
@MainActor
private final class Drawn {
    var hold = PageHold()
    /// Which rows are new since the last drawing (a redraw with no change gets the same answer: a streaming reply costs nothing).
    private var arrivals = Arrivals()

    /// Nothing drawn yet (a chat still on its first pages shows the spinner).
    var nothing: Bool { arrivals.count == 0 }

    /// What coming to `rows` asks of the screen: whether to animate, and what arrived.
    func plan(_ rows: [TimelineRow]) -> ArrivalPlan { arrivals.plan(rows) }
}

private struct FollowsWords: ViewModifier {
    let live: LiveWords
    let words: String?

    func body(content: Content) -> some View {
        content.task(id: words) { await live.follow(words) }
    }
}

/// A page over the chat (its highlights, its threads): the whole screen on a phone, a tall card on an iPad.
struct GrownOutOfBar<Page: View>: ViewModifier {
    @Binding var shown: Bool
    let closed: () -> Void
    @ViewBuilder var page: () -> Page

    func body(content: Content) -> some View {
        if UIDevice.current.userInterfaceIdiom == .pad {
            content.sheet(isPresented: $shown, onDismiss: closed) { page().environment(\.overApp, true).presentationSizing(TallCard(tallest: 780)) }
        } else {
            content.fullScreenCover(isPresented: $shown, onDismiss: closed) { page() }
        }
    }
}

/// A chat being read: its words are followed, and what comes in it is seen as it comes. Not while an iPad keeps it under Work's
/// page: what comes then is new when the reader is back.
private struct Watched: ViewModifier {
    let slot: String
    let screen: String
    let activeAt: Int?
    @Environment(AppModel.self) private var model
    @Environment(\.underWork) private var underWork

    func body(content: Content) -> some View {
        content
            // Followed by this, not by onAppear and onDisappear (see WhileInWindow).
            .background { if !underWork { following } }
            .onChange(of: activeAt) { seen() }
            .onChange(of: underWork) { seen() }
    }

    private func seen() {
        if !underWork, let activeAt { model.seen.markSeen(slot, at: activeAt) }
    }

    private var following: WhileInWindow {
        let sync = model.sync
        let screen = screen
        return WhileInWindow(id: slot, came: { sync.follow($0, screen: screen) }, left: { sync.unfollow($0, screen: screen) })
    }
}

/// A Cards deck to open, by its message's id.
struct DeckRequest: Identifiable {
    let id: String
}

/// For a page of its own over the chat, or beside it: the chat's threads are named in its words too, and `open` goes to one.
private struct NamesThreads: ViewModifier {
    let ids: ThreadIds
    let open: (String) -> Void

    func body(content: Content) -> some View {
        content
            .environment(\.threadIds, ids)
            .environment(\.openURL, OpenURLAction { url in
                guard let thread = ThreadLink.slot(of: url) else { return .systemAction }
                open(thread)
                return .handled
            })
    }
}

/// The thread a card's Merge… opens the Ready to merge sheet for.
private struct MergeTarget: Identifiable {
    let id: String
}
