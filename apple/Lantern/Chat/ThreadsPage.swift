import LanternProtocol
import LanternStore
import LanternView
import SwiftUI

/// In the bar of a chat with threads: opens its Threads page. A dot on it says a thread needs you (saffron) or is at work (blue);
/// with neither it is plain.
struct ThreadsButton: View {
    let state: ThreadsButtonState
    let open: () -> Void
    @Environment(\.theme) private var theme

    var body: some View {
        Button(action: open) {
            Image(systemName: "checklist")
                .overlay(alignment: .topTrailing) {
                    if let dot {
                        Circle()
                            .fill(dot)
                            .frame(width: 9, height: 9)
                            .offset(x: 3, y: -3)
                            .transition(.scale.combined(with: .opacity))
                    }
                }
                .animation(.calm(.smooth(duration: 0.25)), value: state.tint)
        }
        .accessibilityLabel("Threads, \(state.line)")
        .accessibilityHint("Lists what each one is doing")
    }

    private var dot: Color? {
        switch state.tint {
        case .needsYou: theme.accent
        case .working: theme.working
        case .idle: nil
        }
    }
}

/// A page's way in and out: it zooms out of the button it came from and back into it. With Reduce Motion it is the system's
/// plain cross-fade.
struct ZoomOutOfButton: ViewModifier {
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

/// A chat's threads as a page over the chat.
struct ThreadsPage: View {
    /// What the page of chat `slot` and its button are matched by.
    static func source(_ slot: String) -> String { "threads-\(slot)" }
    let slot: String
    /// It stands on a chat's page: the bar has its own Back.
    var pushed = false
    let pick: (String) -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        ThreadsList(slot: slot, pick: pick)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if !pushed {
                    ToolbarItem(placement: .topBarLeading) {
                        // The whole screen on a phone goes back to the chat; the card on an iPad closes.
                        if UIDevice.current.userInterfaceIdiom == .pad {
                            Button("Close", systemImage: "xmark") { dismiss() }
                        } else {
                            Button("Back to the chat", systemImage: "chevron.backward") { dismiss() }
                        }
                    }
                }
            }
    }
}

/// A chat's threads: what they made, then the threads by what they need (Waiting on you, Ready to merge, Working, Idle), each
/// group oldest thread first and folding under its name. A row is a mark that says how the thread stands, its name, one line of
/// what it does, and under it the one thing to do about it or how far it has got. A tap opens the thread. The title is a menu of
/// the page's other views: the suggested threads, and the folder's artifacts.
struct ThreadsList: View {
    let slot: String
    /// On an iPad, a coordinator's project is a column of its threads beside its chat, under the project's name.
    var column: String?
    let pick: (String) -> Void
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @Environment(\.overApp) private var overApp
    @Environment(\.dynamicTypeSize) private var typeSize
    #if DEBUG
        @State private var folded: Set<String> = Fixture.at == "coordinator-resolved" ? [] : [Self.resolvedTitle]
        @State private var view: Show = Fixture.at?.hasPrefix("coordinator-suggested") == true ? .suggested : Fixture.at == "coordinator-artifacts" ? .artifacts : .threads
        @State private var searching = Fixture.at == "coordinator-search"
        @State private var query = Fixture.at == "coordinator-search" ? "form" : ""
    #else
        /// The groups folded under their names. Resolved is, until it is asked for.
        @State private var folded: Set<String> = [Self.resolvedTitle]
        @State private var view: Show = .threads
        @State private var searching = false
        @State private var query = ""
    #endif
    @FocusState private var typing: Bool
    @State private var problem: String?
    /// The threads being marked done (true) or open again (false), until the Mac has answered.
    @State private var marking: [String: Bool] = [:]
    /// Why one couldn't be, said on its own row.
    @State private var unmarked: [String: String] = [:]
    /// Counts the ones that went through, for the tap that is felt.
    @State private var markedCount = 0
    /// What the user just set the approvals switch to, until the Mac's list says so too.
    @State private var approvalsAsked: Bool?
    /// The full note of the approvals switch is folded away until the user asks for it.
    @State private var showApprovalsNote = false
    /// The suggested rows as drawn (see `SuggestionShelf`): their view stays while its last one leaves.
    @State private var shelf: SuggestionShelf?
    /// The page's title has scrolled away, so the bar says it.
    @State private var scrolled = false
    @State private var width: CGFloat = 0
    @State private var opened: OpenedArtifact?
    @State private var merging: MergeTarget?
    /// The marks and the tags grow with the words beside them.
    @ScaledMetric(relativeTo: .body) private var mark: CGFloat = 22
    @ScaledMetric(relativeTo: .footnote) private var tagHeight: CGFloat = 30

    private static let resolvedTitle = "Resolved"
    private static let artifactsTitle = "Artifacts"
    private static let top = "top"
    /// Between a mark and its words, and between the page's edge and either.
    private static let gap: CGFloat = 13
    private static let margin: CGFloat = 20

    private enum Show: Hashable { case threads, suggested, artifacts }

    struct MergeTarget: Identifiable { let id: String }

    var body: some View {
        TimelineView(.periodic(from: .now, by: 30)) { context in
            content(now: Int(context.date.timeIntervalSince1970 * 1000))
        }
        .background(theme.page(overApp: overApp).ignoresSafeArea())
        .navigationTitle(column ?? title)
        .toolbar {
            if column == nil {
                ToolbarItem(placement: .principal) {
                    Text(title)
                        .font(.headline)
                        .foregroundStyle(theme.ink)
                        .opacity(scrolled ? 1 : 0)
                        .animation(.easeInOut(duration: 0.2), value: scrolled)
                        .accessibilityHidden(!scrolled)
                }
            }
            if view == .threads, !searching {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Search threads", systemImage: "magnifyingglass") {
                        withAnimation(.calm(.smooth(duration: 0.25))) { searching = true }
                    }
                }
            }
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .sensoryFeedback(.success, trigger: markedCount)
        .sheet(item: $opened) { ArtifactAlone(slot: slot, artifact: $0.artifact).themed().environment(model) }
        .sheet(item: $merging) { ReadyToMergeSheet(slot: $0.id).themed().environment(model).halfOrFullSheet() }
        .background { ShelfFollower(slot: slot) }
        #if DEBUG
            // `-at threads-five-resolve` (`-refused`): resolves a thread after a moment, so the row's wait can be seen.
            .task {
                guard Fixture.at?.hasPrefix("threads-five-resolve") == true else { return }
                try? await Task.sleep(for: .seconds(2))
                let now = Int(Date().timeIntervalSince1970 * 1000)
                guard let e = threadsOf(model.sync.state.chats, lead: slot, now: now)?.groups.flatMap(\.rows).first(where: { $0.slot == "w2" }) else { return }
                resolve(e, true)
            }
        #endif
        // The iPad's column outlives its project: the next one's page starts afresh.
        .onChange(of: slot) {
            shelf = nil
            view = .threads
            endSearch()
        }
        // Off the Suggested view, its rows are forgotten: it opens next on what the Mac lists then.
        .onChange(of: view) { shelf = nil }
        .onChange(of: model.sync.state.chats.first { $0.slot == slot }?.answersApprovals) { approvalsAsked = nil }
    }

    private var title: String {
        switch view {
        case .threads: "Threads"
        case .suggested: "Suggested"
        case .artifacts: Self.artifactsTitle
        }
    }

    @ViewBuilder
    private func content(now: Int) -> some View {
        let s = model.sync.state
        let threads = threadsOf(beforeMarking(s.chats, marking), lead: slot, now: now, workingSince: s.workingSince, waiting: s.waiting, seen: model.seen.marks)
        let others = otherChatsOf(s.chats, coordinator: slot, now: now, workingSince: s.workingSince, seen: model.seen.marks)
        let suggested = suggestionsOf(s.chats, lead: slot)
        let artifacts = ArtifactShelf.shared.items[slot] ?? []
        ScrollViewReader { reader in
            List {
                Group {
                    heading(suggested: max(suggested.count, shelf?.rows.count ?? 0), artifacts: artifacts.count)
                        .id(Self.top)
                    switch view {
                    case .threads: rows(threads, others: others, artifacts: artifacts, now: now)
                    case .suggested: suggestions(any: !suggested.isEmpty || shelf?.rows.isEmpty == false)
                    case .artifacts: artifactGrid(artifacts, now: now)
                    }
                }
                .listRowInsets(EdgeInsets(top: 0, leading: Self.margin, bottom: 0, trailing: Self.margin))
                .listRowBackground(Color.clear)
                .listRowSeparator(.hidden)
            }
            .listStyle(.plain)
            .environment(\.defaultMinListRowHeight, 0)
            .scrollContentBackground(.hidden)
            .scrollDismissesKeyboard(.immediately)
            // On a wide page the rows keep to a column a line can be read across.
            .contentMargins(.horizontal, column == nil ? max(0, (width - 720) / 2) : 0, for: .scrollContent)
            .contentMargins(.bottom, 24, for: .scrollContent)
            .onScrollGeometryChange(for: Bool.self) { $0.contentOffset.y + $0.contentInsets.top > 44 } action: { scrolled = $1 }
            .animation(.calm(.smooth(duration: 0.35)), value: threads?.groups.map { [$0.title] + $0.rows.map(\.slot) })
            .animation(.calm(.smooth(duration: 0.35)), value: others.map(\.slot))
            .animation(.calm(.smooth(duration: 0.35)), value: artifacts.isEmpty)
            .animation(.calm(.smooth(duration: 0.3)), value: folded)
            .animation(.calm(.smooth(duration: 0.3)), value: view)
            // The field takes the title's place, which may have scrolled away.
            .onChange(of: searching) { if searching { reader.scrollTo(Self.top, anchor: .top) } }
        }
    }

    // MARK: The page's title

    /// The title, a menu when there is more than the threads to see; the search field in its place while searching.
    @ViewBuilder
    private func heading(suggested: Int, artifacts: Int) -> some View {
        Group {
            if searching {
                searchField
            } else if suggested > 0 || artifacts > 0 || view != .threads {
                Menu {
                    Picker("Show", selection: $view) {
                        Text("Threads").tag(Show.threads)
                        if suggested > 0 || view == .suggested { Text("Suggested · \(suggested)").tag(Show.suggested) }
                        if artifacts > 0 || view == .artifacts { Text("\(Self.artifactsTitle) · \(artifacts)").tag(Show.artifacts) }
                    }
                } label: {
                    HStack(spacing: 8) {
                        titleText
                        Image(systemName: "chevron.up.chevron.down")
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(theme.ink2)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(title)
                .accessibilityHint("Shows the page's other views")
            } else {
                titleText
            }
        }
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        .padding(.top, 6)
        .padding(.bottom, 6)
    }

    private var titleText: some View {
        Text(title)
            .font(.lantern(.heading))
            .foregroundStyle(theme.ink)
            .contentTransition(.opacity)
            // One word: it doesn't break while the page is still as small as its button.
            .fixedSize()
            .accessibilityAddTraits(.isHeader)
    }

    private var searchField: some View {
        HStack(spacing: 12) {
            HStack(spacing: 8) {
                Image(systemName: "magnifyingglass").foregroundStyle(theme.muted).accessibilityHidden(true)
                TextField("Search threads", text: $query)
                    .focused($typing)
                    .submitLabel(.done)
                    .autocorrectionDisabled()
                    .foregroundStyle(theme.ink)
            }
            .padding(.horizontal, 14)
            .frame(minHeight: 44)
            .background(theme.card(overApp: overApp), in: Capsule())
            Button("Cancel") { withAnimation(.calm(.smooth(duration: 0.25))) { endSearch() } }
                .buttonStyle(.plain)
                .foregroundStyle(theme.accentInk)
                .frame(minHeight: 44)
        }
        .font(.lantern(.body))
        // Once it is there to type in (its row is made as it scrolls into sight).
        .task { typing = true }
    }

    private func endSearch() {
        typing = false
        searching = false
        query = ""
    }

    // MARK: Its views

    @ViewBuilder
    private func rows(_ threads: ChatThreads?, others: [ThreadEntry], artifacts: [Artifact], now: Int) -> some View {
        let approvals = approvalsSwitchOf(model.sync.state.chats, slot: slot, macHas: macHasApprovals)
        let groups = (threads?.groups ?? []) + (others.isEmpty ? [] : [ThreadGroup(title: "Other chats", rows: others)])
            + (threads.map { $0.resolved.isEmpty ? [] : [ThreadGroup(title: Self.resolvedTitle, rows: $0.resolved)] } ?? [])
        let looking = searching && !query.trimmingCharacters(in: .whitespaces).isEmpty
        let shown = looking ? groups.map { ThreadGroup(title: $0.title, rows: threadsMatching(query, in: $0.rows)) }.filter { !$0.rows.isEmpty } : groups
        if !artifacts.isEmpty, !searching {
            groupTitle(Self.artifactsTitle, count: nil)
            if !folded.contains(Self.artifactsTitle) {
                strip(artifacts)
                    .listRowInsets(EdgeInsets())
            }
        }
        ForEach(shown) { g in
            groupTitle(g.title, count: g.rows.count, folds: !looking)
            if looking || !folded.contains(g.title) {
                ForEach(g.rows) { row($0, resolvable: g.title != "Other chats") }
            }
        }
        if let problem {
            Label(problem, systemImage: "exclamationmark.triangle.fill")
                .font(.lantern(.footnote))
                .foregroundStyle(theme.del)
                .padding(.vertical, 12)
        }
        if groups.isEmpty {
            ContentUnavailableView("No threads yet", systemImage: "checklist",
                                   description: Text("Ask for work in the chat. The coordinator hands each area of it to a thread of its own."))
                .padding(.top, 60)
        } else if looking, shown.isEmpty {
            ContentUnavailableView.search(text: query).padding(.top, 40)
        }
        if let approvals, !searching { approvalsRow(approvals) }
    }

    @ViewBuilder
    private func suggestions(any: Bool) -> some View {
        if any {
            SuggestedCard(slot: slot, inSheet: true, held: $shelf)
        } else {
            ContentUnavailableView("Nothing suggested", systemImage: "sparkles", description: Text("Threads the coordinator thinks are worth starting show up here."))
                .padding(.top, 60)
        }
    }

    @ViewBuilder
    private func artifactGrid(_ items: [Artifact], now: Int) -> some View {
        if items.isEmpty {
            ContentUnavailableView("No artifacts yet", systemImage: "square.on.square.dashed", description: Text(artifactsEmpty))
                .padding(.top, 60)
        } else {
            // A list row for each row of tiles. A lazy grid in one row measures itself again as its tiles come in, and the list with
            // it, until the system stops the app.
            let across = max(2, Int((min(width, 720) - 2 * Self.margin + 14) / 180))
            ForEach(Array(stride(from: 0, to: items.count, by: across)), id: \.self) { start in
                HStack(alignment: .top, spacing: 14) {
                    ForEach(0 ..< across, id: \.self) { i in
                        if start + i < items.count {
                            let a = items[start + i]
                            Button { opened = OpenedArtifact(artifact: a) } label: { ArtifactTile(slot: slot, artifact: a, when: short(ago(a.modified, now: now))) }
                                .buttonStyle(PressedRow())
                                .id(a.name)
                        } else {
                            Color.clear.frame(maxWidth: .infinity, maxHeight: 0).accessibilityHidden(true)
                        }
                    }
                }
                .padding(.top, 8)
                .padding(.bottom, 12)
            }
        }
    }

    /// The newest artifacts in a row to swipe through.
    private func strip(_ items: [Artifact]) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            LazyHStack(alignment: .top, spacing: 14) {
                ForEach(items.prefix(8)) { a in
                    Button { opened = OpenedArtifact(artifact: a) } label: { ArtifactTile(slot: slot, artifact: a).frame(width: 190) }
                        .buttonStyle(PressedRow())
                }
            }
            .scrollTargetLayout()
        }
        .contentMargins(.horizontal, Self.margin, for: .scrollContent)
        .scrollTargetBehavior(.viewAligned)
        .fixedSize(horizontal: false, vertical: true)
        .padding(.bottom, 10)
    }

    // MARK: A group's name

    /// "Waiting on you · 2", which folds the group under it.
    private func groupTitle(_ title: String, count: Int?, folds: Bool = true) -> some View {
        let isFolded = folded.contains(title)
        return Button {
            if isFolded { folded.remove(title) } else { folded.insert(title) }
        } label: {
            HStack(spacing: 8) {
                Text(count.map { "\(title) · \($0)" } ?? title).monospacedDigit()
                if folds {
                    Image(systemName: "chevron.down")
                        .font(.system(size: 12, weight: .semibold))
                        .rotationEffect(.degrees(isFolded ? -90 : 0))
                }
            }
            .font(.lantern(.callout))
            .foregroundStyle(theme.ink2)
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!folds)
        .padding(.top, 8)
        .accessibilityAddTraits(.isHeader)
        .accessibilityValue(!folds ? "" : isFolded ? "Folded" : "Open")
        .accessibilityHint(!folds ? "" : isFolded ? "Shows them" : "Folds them away")
    }

    // MARK: A thread

    /// What a row says under the thread's name: what it asks, or what it is doing in words. Never a command: the
    /// line is `plainStatus`, and with none the thread's state.
    private func sub(_ e: ThreadEntry) -> String {
        if let done = marking[e.slot] { return done ? "Resolving…" : "Reopening…" }
        if let why = unmarked[e.slot] { return why }
        if e.status == .needsYou { return e.asks ?? e.line ?? "Waiting on you" }
        if e.failed { return "Stopped on an error" }
        return e.line ?? e.label
    }

    /// One thread. The row opens it; what hangs under it does the one thing it says. `resolvable`: a thread of this chat (a chat
    /// beside it can't be marked resolved).
    private func row(_ e: ThreadEntry, resolvable: Bool) -> some View {
        let waits = e.status == .needsYou
        let busy = marking[e.slot] != nil
        let refused = !busy && unmarked[e.slot] != nil
        let lines = typeSize.isAccessibilitySize ? 3 : 1
        let mayMark = mayResolve && resolvable && !busy
        return VStack(alignment: .leading, spacing: 9) {
            Button { pick(e.slot) } label: {
                HStack(alignment: .top, spacing: Self.gap) {
                    ZStack {
                        if busy {
                            ProgressView().tint(theme.ink2).transition(.opacity).accessibilityHidden(true)
                        } else {
                            ThreadMarkView(mark: e.mark).transition(.opacity)
                        }
                    }
                    .frame(width: mark, height: mark)
                    VStack(alignment: .leading, spacing: 4) {
                        HStack(alignment: .firstTextBaseline, spacing: 10) {
                            Text(e.title)
                                .font(.lantern(.body))
                                .foregroundStyle(e.resolved ? theme.ink2 : theme.ink)
                                .lineLimit(lines)
                                .frame(maxWidth: .infinity, alignment: .leading)
                            if e.unread {
                                Circle().fill(theme.ink).frame(width: 9, height: 9).accessibilityLabel("New")
                            } else if let last = e.last {
                                Text(last).font(.lantern(.callout).monospacedDigit()).foregroundStyle(theme.muted)
                            }
                        }
                        Text(sub(e))
                            .font(.lantern(.callout))
                            .foregroundStyle(refused ? theme.del : theme.ink2)
                            .lineLimit(refused ? 4 : lines)
                            .contentTransition(.opacity)
                    }
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(PressedRow())
            .accessibilityElement(children: .combine)
            .accessibilityHint(waits ? "Opens this thread to answer it" : "Opens this thread")
            .accessibilityActions {
                if waits, let asks = e.asks {
                    Button("Copy Question") { UIPasteboard.general.string = asks }
                }
                if mayMark { Button(e.resolved ? "Reopen" : "Resolve") { resolve(e, !e.resolved) } }
            }
            if let tag = e.tag {
                tagView(tag, of: e)
                    .padding(.leading, mark + Self.gap)
                    .opacity(busy ? 0.4 : 1)
                    .disabled(busy)
            }
        }
        .padding(.vertical, 11)
        .background {
            if e.tag != nil {
                // From under the mark to the middle of what hangs there.
                Branch(x: mark / 2, top: 11 + mark + 5, end: mark + Self.gap - 5, foot: 11 + tagHeight / 2)
                    .stroke(theme.line, style: StrokeStyle(lineWidth: 1.5, lineCap: .round))
                    .accessibilityHidden(true)
            }
        }
        .contextMenu {
            if waits, let asks = e.asks {
                Button("Copy Question", systemImage: "doc.on.doc") { UIPasteboard.general.string = asks }
            }
            if mayMark {
                if e.resolved {
                    Button("Reopen", systemImage: "arrow.uturn.backward") { resolve(e, false) }
                } else {
                    Button("Resolve", systemImage: "checkmark.circle") { resolve(e, true) }
                }
            }
        }
        .swipeActions(edge: .trailing) {
            if mayMark {
                if e.resolved {
                    Button("Reopen") { resolve(e, false) }.tint(theme.accent)
                } else {
                    Button("Resolve") { resolve(e, true) }.tint(theme.done)
                }
            }
        }
        .accessibilityElement(children: .contain)
    }

    @ViewBuilder
    private func tagView(_ tag: ThreadTag, of e: ThreadEntry) -> some View {
        switch tag {
        case .answer:
            Button { pick(e.slot) } label: { tagLabel("Answer", icon: "arrowshape.turn.up.left", ink: theme.accentInk, fill: theme.accentSoft) }
                .buttonStyle(PressedRow())
                .accessibilityLabel("Answer \(e.title)")
        case .merge:
            Button { merging = MergeTarget(id: e.slot) } label: { tagLabel("Merge", icon: "arrow.triangle.merge", ink: theme.done, fill: theme.done.opacity(0.14)) }
                .buttonStyle(PressedRow())
                .accessibilityLabel("Merge \(e.title)")
                .accessibilityHint("Shows what changed and asks whether to merge it")
        case let .steps(words):
            tagLabel(words, icon: "list.bullet", ink: theme.ink2, fill: theme.card(overApp: overApp))
        }
    }

    private func tagLabel(_ words: String, icon: String, ink: Color, fill: Color) -> some View {
        HStack(spacing: 6) {
            Image(systemName: icon).imageScale(.small).accessibilityHidden(true)
            Text(words).monospacedDigit().contentTransition(.numericText())
        }
        .font(.lantern(.footnote).weight(.medium))
        .foregroundStyle(ink)
        .padding(.horizontal, 12)
        .frame(height: tagHeight)
        .background(fill, in: Capsule())
        .contentShape(Capsule())
    }

    /// Marks a thread done, or open again, on the Mac. Its row says so from the tap until the Mac has answered, and then moves.
    private func resolve(_ e: ThreadEntry, _ done: Bool) {
        guard marking[e.slot] == nil else { return }
        let calm = Animation.calm(.smooth(duration: 0.25))
        withAnimation(calm) {
            unmarked[e.slot] = nil
            marking[e.slot] = done
        }
        AccessibilityNotification.Announcement(done ? "Resolving \(e.title)" : "Reopening \(e.title)").post()
        Task {
            // Long enough to be read when the Mac answers at once, so the row doesn't flicker on its way.
            async let read: Void? = try? Task.sleep(for: .milliseconds(450))
            var why: String?
            do {
                try await tell(e.slot, done)
            } catch {
                why = resolveProblem(error)
            }
            _ = await read
            withAnimation(calm) {
                marking[e.slot] = nil
                unmarked[e.slot] = why
            }
            if why == nil { markedCount += 1 }
            AccessibilityNotification.Announcement(why ?? (done ? "\(e.title), resolved" : "\(e.title), open again")).post()
            // Read, it gives the row's own line back (unless another try has begun).
            guard why != nil else { return }
            try? await Task.sleep(for: .seconds(8))
            if marking[e.slot] == nil { withAnimation(calm) { unmarked[e.slot] = nil } }
        }
    }

    private func tell(_ slot: String, _ done: Bool) async throws {
        #if DEBUG
            if Fixture.requested != nil {
                try await Task.sleep(for: .seconds(2))
                if Fixture.at?.hasSuffix("-refused") == true { throw SyncError("Your Mac didn't answer. Try again.") }
                model.sync.apply(.threadResolved(slot: slot, resolved: done))
                return model.sync.flush()
            }
        #endif
        try await model.sync.resolveThread(slot, resolved: done)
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

    // MARK: The approvals switch

    /// "Answer its threads' approvals": the last thing on the page, its one line of what it may allow under it, and the whole note
    /// one tap away. Off until the user turns it on, and only while the chat is on Auto.
    private func approvalsRow(_ a: ApprovalsSwitch) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Toggle(isOn: Binding(get: { approvalsAsked ?? a.on }, set: { setApprovals($0) })) {
                Text("Answer its threads' approvals")
                    .font(.lantern(.body))
                    .foregroundStyle(theme.ink)
            }
            .tint(theme.accent)
            Group {
                Text(showApprovalsNote ? a.note : a.short)
                    .foregroundStyle(a.warns && !showApprovalsNote ? theme.accentInk : theme.ink2)
                    .fixedSize(horizontal: false, vertical: true)
                Button(showApprovalsNote ? "Less" : "What it may allow") {
                    withAnimation(.calm(.smooth(duration: 0.25))) { showApprovalsNote.toggle() }
                }
                .buttonStyle(.plain)
                .foregroundStyle(theme.accentInk)
            }
            .font(.lantern(.footnote))
        }
        .padding(16)
        .background(theme.card(overApp: overApp), in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .padding(.top, 28)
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
}

/// How a thread stands, as one round mark: half filled while it waits on you, its checklist filling the ring while it works (with
/// a dot that breathes), the merge sign when it is ready, a dotted ring at rest.
struct ThreadMarkView: View {
    let mark: ThreadMark
    @Environment(\.theme) private var theme

    var body: some View {
        switch mark {
        case .waiting: symbol("circle.righthalf.filled", theme.accent, "Waiting on you")
        case .ready: symbol("checkmark.circle", theme.done, "Ready to merge")
        case .failed: symbol("exclamationmark.circle", theme.del, "Stopped on an error")
        case .idle: symbol("circle.dotted", theme.muted, "Idle")
        case .resolved: symbol("checkmark.circle", theme.faint, "Resolved")
        case let .working(part):
            ZStack {
                Circle().strokeBorder(theme.line, lineWidth: 2)
                if let part {
                    Circle()
                        .inset(by: 1)
                        .trim(from: 0, to: part)
                        .stroke(theme.working, style: StrokeStyle(lineWidth: 2, lineCap: .round))
                        .rotationEffect(.degrees(-90))
                        .animation(.calm(.smooth(duration: 0.5)), value: part)
                }
                WorkingDot(color: theme.working).scaleEffect(0.85)
            }
            .padding(1)
            .accessibilityElement()
            .accessibilityLabel("Working")
        }
    }

    private func symbol(_ name: String, _ color: Color, _ says: String) -> some View {
        Image(systemName: name)
            .resizable()
            .scaledToFit()
            .fontWeight(.medium)
            .foregroundStyle(color)
            .accessibilityLabel(says)
    }
}

/// The line from a row's mark down to what hangs under the row, round at its corner.
private nonisolated struct Branch: Shape {
    let x: CGFloat
    let top: CGFloat
    let end: CGFloat
    /// How far over the row's foot the line turns.
    let foot: CGFloat

    func path(in rect: CGRect) -> Path {
        let y = rect.maxY - foot
        let corner = min(9, end - x, max(0, y - top))
        var p = Path()
        guard y > top else { return p }
        p.move(to: CGPoint(x: x, y: top))
        p.addLine(to: CGPoint(x: x, y: y - corner))
        p.addQuadCurve(to: CGPoint(x: x + corner, y: y), control: CGPoint(x: x, y: y))
        p.addLine(to: CGPoint(x: end, y: y))
        return p
    }
}

/// A row or a card dims a little under the finger.
private struct PressedRow: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .opacity(configuration.isPressed ? 0.55 : 1)
            .animation(.easeOut(duration: configuration.isPressed ? 0.08 : 0.25), value: configuration.isPressed)
    }
}
