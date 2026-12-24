import LanternProtocol
import LanternStore
import LanternView
import SwiftUI

/// Beside a chat's message box, as on the Mac's line over it: in a chat with threads, a round button with a threads glyph and the
/// count of its open threads on its corner. A thin ring turns while any works and the count turns saffron when one needs you; it
/// is the only place the threads are listed, and opens them in a half sheet. Nothing, and no room, otherwise (a thread is on top
/// of its chat, so Back is its way back).
struct ThreadsButton: View {
    let slot: String
    /// Opens a thread on top of this chat.
    let openThread: (String) -> Void
    /// How the threads stand, nil for a chat without threads or other chats (then there is no button): the chat screen works it out
    /// once, to animate the button in and out on the same condition.
    let state: ThreadsButtonState?
    /// The chat has other chats beside it (a coordinator's project), which the sheet lists too.
    let hasOthers: Bool
    /// Its gap to the screen's foot: the bar's 8pt, or the docked card's 6pt, so the circle sits level with what is beside it.
    var bottom: CGFloat = 8
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// Half height to start with on a phone (an iPad's card opens whole); a fixture may start it tall (`-at threads-five-large`).
    #if DEBUG
        @State private var detent: PresentationDetent = Fixture.at?.hasSuffix("-large") == true || UIDevice.current.userInterfaceIdiom == .pad ? .large : .medium
    #else
        @State private var detent: PresentationDetent = UIDevice.current.userInterfaceIdiom == .pad ? .large : .medium
    #endif
    #if DEBUG
        @State private var open = Fixture.at == "threads-open" || Fixture.at?.hasPrefix("coordinator-") == true
            || (Fixture.at?.hasPrefix("threads-five") == true && Fixture.at?.hasSuffix("-tap") != true)
    #else
        @State private var open = false
    #endif
    /// The thread picked in the sheet: it slides in once the sheet is down, so the two moves don't overlap.
    @State private var picked: String?
    /// The sheet grows out of this button and folds back into it.
    @Namespace private var zoom

    var body: some View {
        if let state {
            Button { open = true } label: { round(state).matchedTransitionSource(id: "threads", in: zoom) }
                .buttonStyle(.plain)
                .accessibilityLabel("Threads, \(state.line)")
                .accessibilityHint(!hasOthers ? "Lists this chat's threads" : "Lists this chat's threads and the other chats in this project")
                .sheet(isPresented: $open, onDismiss: {
                    guard let thread = picked else { return }
                    picked = nil
                    openThread(thread)
                }) {
                    ThreadsSheet(slot: slot) { thread in
                        picked = thread
                        open = false
                    }
                    .themed()
                    .environment(model)
                    .presentationDetents(UIDevice.current.userInterfaceIdiom == .pad ? [.large] : [.medium, .large], selection: $detent)
                    // An iPad draws a sheet as a card; a tall one, so the list shows more than five rows.
                    .presentationSizing(TallCard())
                    .modifier(ZoomOutOfButton(id: "threads", namespace: zoom, reduced: reduceMotion))
                }
                #if DEBUG
                    // A fixture that taps it for us (a simulator can't): open after 2 s, shut after 5 s, so the move can be photographed.
                    .task {
                        guard Fixture.at?.hasSuffix("-tap") == true else { return }
                        try? await Task.sleep(for: .seconds(2))
                        open = true
                        try? await Task.sleep(for: .seconds(CommandLine.arguments.contains("-slowmo") ? 12 : 3))
                        open = false
                    }
                #endif
                // Level with the bar: its shapes are 46pt tall and sit 8pt up from the edge.
                .padding(.trailing, 12)
                .padding(.bottom, bottom)
                .transition(.scale(scale: 0.6).combined(with: .opacity))
        }
    }

    /// The 46pt circle, as tall as the bar's other shapes: a threads glyph on plain glass, a thin ring that turns while a thread
    /// works, and the count on its corner (saffron when a thread needs you).
    private func round(_ state: ThreadsButtonState) -> some View {
        Image(systemName: "arrow.triangle.branch")
            .font(.system(size: 19, weight: .semibold))
            .foregroundStyle(theme.ink)
            .frame(width: 46, height: 46)
            .glassEffect(theme.overChat.interactive(), in: Circle())
            .overlay { ring(working: state.working) }
            .overlay(alignment: .topTrailing) {
                if state.count > 0 {
                    let needs = state.tint == .needsYou
                    Text("\(state.count)")
                        .font(.system(size: 11, weight: .bold).monospacedDigit())
                        .foregroundStyle(needs ? theme.onAccent : theme.ink)
                        .padding(.horizontal, 5)
                        .frame(minWidth: 18, minHeight: 18)
                        .background(needs ? theme.accent : theme.raised, in: Capsule())
                        .overlay(Capsule().stroke(theme.ground, lineWidth: 1.5))
                        .offset(x: 4, y: -4)
                }
            }
            .zIndex(1)
            .contentShape(Circle())
    }

    /// The thin ring: an arc that goes round the edge while any thread works, nothing otherwise (a still button is a quiet one).
    @ViewBuilder
    private func ring(working: Bool) -> some View {
        if working {
            TimelineView(.animation(paused: reduceMotion)) { context in
                let turn = reduceMotion ? 0 : context.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 1.2) / 1.2
                ZStack {
                    Circle()
                        .trim(from: 0, to: reduceMotion ? 1 : 0.28)
                        .stroke(theme.working, style: StrokeStyle(lineWidth: 2, lineCap: .round))
                        .rotationEffect(.degrees(turn * 360 - 90))
                }
                .padding(1)
            }
            .allowsHitTesting(false)
            .accessibilityHidden(true)
            .transition(.opacity)
        }
    }
}

/// The sheet's way in and out: it zooms out of the button it came from and back into it. With Reduce Motion it is the system's
/// plain cross-fade.
private struct ZoomOutOfButton: ViewModifier {
    let id: String
    let namespace: Namespace.ID
    let reduced: Bool

    @ViewBuilder
    func body(content: Content) -> some View {
        if reduced {
            content
        } else {
            content.navigationTransition(.zoom(sourceID: id, in: namespace))
        }
    }
}

/// A chat's threads in a half sheet, as Apple's own sheets are: an inset grouped list under a plain title with its close button.
/// The threads are grouped by what they need (Waiting on you, Ready to merge, Working, Idle), each group oldest thread first, a row
/// each with the one line of what it does, and Resolved folded at the foot. The approvals switch is the last thing in the list, so
/// nothing is pinned over a row. A tap opens a thread on top of this chat.
struct ThreadsSheet: View {
    let slot: String
    /// On an iPad, a coordinator's project is a column of its threads beside its chat: no sheet's frame, the project's name for a
    /// title.
    var column: String?
    let pick: (String) -> Void
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss
    /// The Resolved group is folded away until it is asked for.
    #if DEBUG
        @State private var showResolved = Fixture.at == "coordinator-resolved"
        @State private var tab: Tab = Fixture.at?.hasPrefix("coordinator-suggested") == true ? .suggested : .threads
    #else
        @State private var showResolved = false
        @State private var tab: Tab = .threads
    #endif
    @State private var problem: String?
    /// What the user just set the approvals switch to, until the Mac's list says so too.
    @State private var approvalsAsked: Bool?
    /// The full note of the approvals switch is folded away until the user asks for it.
    @State private var showApprovalsNote = false

    /// The suggested rows as drawn (see `SuggestionShelf`): the Suggested tab stays while its last one leaves.
    @State private var shelf: SuggestionShelf?

    enum Tab: Hashable { case threads, suggested }

    var body: some View {
        if let column {
            TimelineView(.periodic(from: .now, by: 30)) { context in
                content(now: Int(context.date.timeIntervalSince1970 * 1000))
            }
            .background(theme.ground)
            .navigationTitle(column)
            .toolbarTitleDisplayMode(.large)
        } else {
            NavigationStack {
                TimelineView(.periodic(from: .now, by: 30)) { context in
                    content(now: Int(context.date.timeIntervalSince1970 * 1000))
                }
                .background(theme.surface)
                .navigationTitle("Threads")
                .toolbarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .topBarTrailing) { Button(role: .close) { dismiss() } }
                }
            }
            .presentationDragIndicator(.visible)
        }
    }

    @ViewBuilder
    private func content(now: Int) -> some View {
        let s = model.sync.state
        let threads = threadsOf(s.chats, lead: slot, now: now, workingSince: s.workingSince, waiting: s.waiting)
        let others = otherChatsOf(s.chats, coordinator: slot, now: now, workingSince: s.workingSince)
        let suggested = suggestionsOf(s.chats, lead: slot)
        let approvals = approvalsSwitchOf(s.chats, slot: slot, macHas: macHasApprovals)
        let leaving = shelf?.rows.contains { $0.phase != .resting } == true
        let showing = tab == .suggested && (!suggested.isEmpty || leaving)
        Group {
            if showing {
                ScrollView {
                    SuggestedCard(slot: slot, inSheet: true, held: $shelf)
                        .padding(.horizontal, 16)
                        .padding(.bottom, 24)
                }
                .safeAreaInset(edge: .top, spacing: 0) { tabs(suggested: max(suggested.count, shelf?.rows.count ?? 0)) }
                .transition(.opacity)
            } else if threads != nil || !others.isEmpty || approvals != nil {
                list(threads: threads, others: others, approvals: approvals, tabs: suggested.isEmpty ? nil : suggested.count)
                    .transition(.opacity)
            } else {
                ContentUnavailableView("No threads yet", systemImage: "square.stack",
                                       description: Text("Ask for work in the chat. The coordinator hands each area of it to a thread of its own."))
                    .transition(.opacity)
            }
        }
        .animation(.easeInOut(duration: 0.25), value: showing)
        // Off the tab, its rows are forgotten: it opens next on what the Mac lists then.
        .onChange(of: tab) { shelf = nil }
        // The iPad's column outlives its project: the next one's rows are its own.
        .onChange(of: slot) { shelf = nil }
        .onChange(of: s.chats.first { $0.slot == slot }?.answersApprovals) { approvalsAsked = nil }
    }

    /// The list: a section a group, then the other chats, Resolved, and last the approvals switch. Rows that change group slide to it.
    private func list(threads: ChatThreads?, others: [ThreadEntry], approvals: ApprovalsSwitch?, tabs suggested: Int?) -> some View {
        List {
            if let suggested {
                tabs(suggested: suggested)
                    .listRowInsets(EdgeInsets())
                    .listRowBackground(Color.clear)
                    .listRowSeparator(.hidden)
            }
            if let threads {
                ForEach(threads.groups) { g in
                    Section {
                        ForEach(g.rows) { row($0, resolvable: true) }
                    } header: { groupTitle(g.title, count: g.rows.count, dot: dotColor(g.title)) }
                }
                if !threads.resolved.isEmpty { resolvedSection(threads.resolved) }
            }
            if !others.isEmpty {
                Section {
                    ForEach(others) { row($0, resolvable: false) }
                } header: { groupTitle("Other chats", count: others.count, dot: theme.faint.opacity(0.6)) }
            }
            if let problem {
                Section {
                    Label(problem, systemImage: "exclamationmark.triangle.fill")
                        .font(.lantern(.footnote))
                        .foregroundStyle(theme.del)
                        .listRowBackground(Color.clear)
                }
            }
            if let approvals { approvalsSection(approvals) }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .listSectionSpacing(14)
        .animation(.smooth(duration: 0.35), value: threads)
        .animation(.smooth(duration: 0.35), value: others)
        .animation(.smooth(duration: 0.3), value: showResolved)
    }

    /// "Answer its threads' approvals": a switch in the last section, its one line of what it may allow under it, and the whole note
    /// one tap away. Off until the user turns it on, and only while the chat is on Auto.
    private func approvalsSection(_ a: ApprovalsSwitch) -> some View {
        Section {
            Toggle(isOn: Binding(get: { approvalsAsked ?? a.on }, set: { setApprovals($0) })) {
                Text("Answer its threads' approvals")
                    .font(.lantern(.body))
                    .foregroundStyle(theme.ink)
            }
            .tint(theme.accent)
            .listRowBackground(theme.raised)
        } footer: {
            VStack(alignment: .leading, spacing: 6) {
                Text(showApprovalsNote ? a.note : a.short)
                    .foregroundStyle(a.warns && !showApprovalsNote ? theme.accentInk : theme.ink2)
                    .fixedSize(horizontal: false, vertical: true)
                Button(showApprovalsNote ? "Less" : "What it may allow") {
                    withAnimation(.smooth(duration: 0.25)) { showApprovalsNote.toggle() }
                }
                .buttonStyle(.plain)
                .foregroundStyle(theme.accentInk)
            }
            .font(.lantern(.footnote))
            .textCase(nil)
        }
    }

    private func setApprovals(_ on: Bool) {
        problem = nil
        approvalsAsked = on
        Task {
            do {
                #if DEBUG
                    if Fixture.requested != nil { return }
                #endif
                try await model.sync.setAnswerApprovals(slot, on: on)
            } catch {
                approvalsAsked = nil
                problem = error.localizedDescription
            }
        }
    }

    /// Threads | Suggested: the system's own segmented control.
    private func tabs(suggested: Int) -> some View {
        Picker("Show", selection: $tab) {
            Text("Threads").tag(Tab.threads)
            Text("Suggested · \(suggested)").tag(Tab.suggested)
        }
        .pickerStyle(.segmented)
        // The count changes as a row leaves; animated with it, the segmented control smears its labels across itself.
        .animation(nil, value: suggested)
        .padding(.horizontal, 16)
        .padding(.vertical, 6)
    }

    private func groupTitle(_ title: String, count: Int, dot: Color) -> some View {
        HStack(spacing: 7) {
            Circle().fill(dot).frame(width: 8, height: 8)
            Text(title)
            Text("\(count)").monospacedDigit().foregroundStyle(theme.faint)
        }
        .font(.lantern(.footnote).weight(.semibold))
        .foregroundStyle(theme.ink2)
        .textCase(nil)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }

    private func dotColor(_ title: String) -> Color {
        switch title {
        case "Waiting on you": theme.accent
        case "Working": theme.working
        case "Ready to merge": theme.done
        default: theme.faint.opacity(0.6)
        }
    }

    /// The threads marked done: one row saying how many, which opens them.
    private func resolvedSection(_ rows: [ThreadEntry]) -> some View {
        Section {
            Button { showResolved.toggle() } label: {
                HStack(spacing: 8) {
                    Text("Resolved · \(rows.count)")
                        .font(.lantern(.body))
                        .foregroundStyle(theme.ink2)
                    Spacer(minLength: 6)
                    Image(systemName: "chevron.right")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(theme.faint)
                        .rotationEffect(.degrees(showResolved ? 90 : 0))
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .listRowBackground(theme.raised)
            .accessibilityHint(showResolved ? "Folds the resolved threads away" : "Shows the resolved threads")
            if showResolved { ForEach(rows) { row($0, resolvable: true) } }
        }
    }

    /// Marks a thread done, or open again, on the Mac.
    private func resolve(_ e: ThreadEntry, _ done: Bool) {
        problem = nil
        Task {
            do {
                #if DEBUG
                    if Fixture.requested != nil { return }
                #endif
                try await model.sync.resolveThread(e.slot, resolved: done)
            } catch {
                problem = error.localizedDescription
            }
        }
    }

    private var macHasApprovals: Bool {
        #if DEBUG
            if Fixture.requested != nil { return true }
        #endif
        return model.sync.hasAnswerApprovals
    }

    private var mayResolve: Bool {
        #if DEBUG
            if Fixture.requested != nil { return true }
        #endif
        return model.sync.hasCoordinator
    }

    /// What a row says under the thread's name: what it asks, or what it is doing in words (and for how long). Never a command: the
    /// line is `plainStatus`, and with none the thread's state.
    private func sub(_ e: ThreadEntry) -> String? {
        if e.resolved { return e.line }
        if e.status == .needsYou { return e.asks.map { "Asks: \($0)" } ?? e.line ?? "Waiting on you" }
        if e.status == .working { return [e.line ?? "Working", e.when].compactMap(\.self).joined(separator: " · ") }
        return e.line ?? e.label
    }

    /// One thread: its name, what it does, and what it needs (Answer when it waits on you). The row opens it.
    /// `resolvable`: a thread of this chat (a chat beside it can't be marked resolved).
    private func row(_ e: ThreadEntry, resolvable: Bool) -> some View {
        let waits = e.status == .needsYou && !e.resolved
        let ready = e.readyToMerge && !e.resolved && !waits
        return Button { pick(e.slot) } label: {
            HStack(spacing: 10) {
                if e.resolved {
                    Image(systemName: "checkmark").font(.system(size: 11, weight: .bold)).foregroundStyle(theme.faint)
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(e.title)
                        .font(.lantern(.body).weight(.medium))
                        .foregroundStyle(e.resolved ? theme.ink2 : theme.ink)
                        .lineLimit(1)
                    if let line = sub(e) {
                        Text(line)
                            .font(.lantern(.footnote))
                            .foregroundStyle(theme.ink2)
                            .lineLimit(1)
                            .contentTransition(.opacity)
                    }
                }
                Spacer(minLength: 6)
                if waits {
                    Text("Answer")
                        .font(.lantern(.footnote).weight(.semibold))
                        .foregroundStyle(theme.onAccent)
                        .padding(.horizontal, 14)
                        .frame(height: 30)
                        .background(theme.accent, in: Capsule())
                } else if ready {
                    // The merge itself is approved on the Mac.
                    Text("Merge on the Mac")
                        .font(.lantern(.caption).weight(.medium))
                        .foregroundStyle(theme.done)
                } else {
                    Image(systemName: "chevron.right")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(theme.faint)
                }
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .listRowBackground(theme.raised)
        .contextMenu {
            if waits, let asks = e.asks {
                Button("Copy Question", systemImage: "doc.on.doc") { UIPasteboard.general.string = asks }
            }
            if mayResolve, resolvable {
                if e.resolved {
                    Button("Reopen", systemImage: "arrow.uturn.backward") { resolve(e, false) }
                } else {
                    Button("Resolve", systemImage: "checkmark.circle") { resolve(e, true) }
                }
            }
        }
        .swipeActions(edge: .trailing) {
            if mayResolve, resolvable {
                if e.resolved {
                    Button("Reopen") { resolve(e, false) }.tint(theme.accent)
                } else {
                    Button("Resolve") { resolve(e, true) }.tint(theme.done)
                }
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityActions {
            if waits, let asks = e.asks {
                Button("Copy Question") { UIPasteboard.general.string = asks }
            }
        }
        .accessibilityHint(waits ? "Opens this thread to answer it" : "Opens this thread")
        .accessibilityAction(named: e.resolved ? "Reopen" : "Resolve") { if mayResolve, resolvable { resolve(e, !e.resolved) } }
    }
}
