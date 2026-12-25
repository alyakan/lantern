import LanternProtocol
import LanternStore
import LanternView
import SwiftUI

/// What became of a step asked for: where it went, or why it didn't. Kept while the item stays as it was when asked.
struct StepOutcome: Equatable {
    let sig: String
    let text: String
    let bad: Bool
}

/// The steps asked of the Mac from Work: which one is on its way, and what became of each. Shared by the list and an item's
/// details, so a step asked from one shows in the other.
@MainActor @Observable
final class WorkSteps {
    var busy: String?
    var outcomes: [String: StepOutcome] = [:]

    /// What became of `item`'s step, while it is as it was when asked.
    func outcome(_ item: RemoteWorkItem) -> StepOutcome? {
        outcomes[item.key].flatMap { $0.sig == item.sig ? $0 : nil }
    }

    /// Asks the Mac to do the step as it was shown. The Mac refuses one that moved on.
    func run(_ item: RemoteWorkItem, sync: Sync) async {
        busy = item.key
        outcomes[item.key] = nil
        defer { if busy == item.key { busy = nil } }
        do {
            let r = try await sync.workStep(item.key, sig: item.sig)
            outcomes[item.key] = StepOutcome(sig: item.sig, text: stepOutcome(r, yours: item.next?.yours == true), bad: false)
        } catch {
            outcomes[item.key] = StepOutcome(sig: item.sig, text: error.localizedDescription, bad: true)
        }
    }
}

/// Where the user's work stands, and what to do next: the Mac works it out (git, GitHub and Linear), this shows it, and a
/// step is asked of the Mac. Its projects as chips over the page; what is your move, what waits, what is ready to ship, and
/// what shipped, folded.
struct WorkView: View {
    /// Opens a chat (an item's details offer the one on its branch).
    var openChat: (String) -> Void = { _ in }
    /// On an iPad: the page beside the list, which shows what is picked here.
    var beside: WorkBeside?
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @State private var only: String?
    #if DEBUG
        @State private var showShipped = Fixture.at == "shipped"
        @State private var detail: WorkDetailKey? = Fixture.at == "details" ? WorkDetailKey(id: "pr-412") : nil
        @State private var openStacks: Set<String> = Fixture.at == "stack" ? ["lantern#530"] : []
    #else
        @State private var showShipped = false
        @State private var detail: WorkDetailKey?
        @State private var openStacks: Set<String> = []
    #endif
    @State private var ownSteps = WorkSteps()
    private var steps: WorkSteps { beside?.steps ?? ownSteps }
    @State private var refreshing = false

    var body: some View {
        if beside != nil {
            framed.navigationBarTitleDisplayMode(.inline)
        } else {
            NavigationStack {
                framed.navigationTitle("Work").toolbarTitleDisplayMode(.inlineLarge)
            }
            .sheet(item: $detail) { key in
                WorkDetailsSheet(key: key.id, steps: steps) { slot in
                    detail = nil
                    openChat(slot)
                }
                .themed()
                .environment(model)
                .halfOrFullSheet()
            }
        }
    }

    /// The page with its Refresh, in whatever bar it stands under.
    private var framed: some View {
        TimelineView(.periodic(from: .now, by: 60)) { context in
            page(now: Int(context.date.timeIntervalSince1970 * 1000))
        }
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button { Task { await refresh() } } label: {
                    if refreshing { ProgressView() } else { Image(systemName: "arrow.clockwise") }
                }
                .accessibilityLabel("Refresh")
                .disabled(refreshing)
            }
        }
        .tint(theme.ink)
        .background(theme.ground)
    }

    /// Opens a piece's details: beside the list on an iPad, else over it.
    private func show(_ key: String) {
        if let beside { beside.picked.wrappedValue = key } else { detail = WorkDetailKey(id: key) }
    }

    /// Asks the Mac to look at git, GitHub and Linear again; what it finds comes in as Work changes.
    private func refresh() async {
        refreshing = true
        try? await model.sync.workRefresh()
        try? await Task.sleep(for: .milliseconds(600))
        refreshing = false
    }

    @ViewBuilder
    private func page(now: Int) -> some View {
        let s = model.sync.state
        if let work = s.work {
            let board = workBoard(work, only: only)
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    // Where things stand is said only when there is nothing to list under it.
                    if !work.looked || work.items.isEmpty {
                        Text(board.stands)
                            .font(.lantern(.body))
                            .foregroundStyle(theme.ink2)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    if !work.blind.isEmpty {
                        Text("Couldn't tell which GitHub account is yours in \(work.blind.joined(separator: ", ")), so its pull requests aren't shown. Refresh to try again.")
                            .font(.lantern(.footnote))
                            .foregroundStyle(theme.ink2)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    if !board.projects.isEmpty { chips(board) }
                    if !board.yourMove.isEmpty {
                        section("Your move", count: board.yourMove.count, tint: theme.accentInk) {
                            entries(board.yourMove, board: board, issues: work.issues, now: now, withStep: { workBucket($0) == .attn || $0.next != nil })
                        }
                    }
                    if !board.waiting.isEmpty {
                        section("Waiting", count: board.waiting.count, tint: theme.muted) {
                            entries(board.waiting, board: board, issues: work.issues, now: now, withStep: { $0.next != nil })
                        }
                    }
                    if !board.ready.isEmpty {
                        section("Ready to ship", count: board.ready.reduce(0) { $0 + $1.items.count }, tint: theme.hue(.ready)) {
                            ForEach(board.ready, id: \.repo) { r in readyRow(r) }
                        }
                    }
                    if !board.done.isEmpty { shipped(board, issues: work.issues, now: now) }
                }
                .padding(.horizontal, 16)
                .padding(.top, 4)
                .padding(.bottom, 32)
                .frame(maxWidth: 640)
                .frame(maxWidth: .infinity)
            }
            .background(theme.ground)
            .refreshable { await refresh() }
            .safeAreaInset(edge: .top, spacing: 0) { ConnectionBanner() }
            .environment(\.workPicked, beside.flatMap { workShown(workBoard(work, only: nil), picked: $0.picked.wrappedValue) })
            .animation(.calm(.smooth(duration: 0.3)), value: board)
            .animation(.calm(.smooth(duration: 0.3)), value: showShipped)
            .animation(.calm(.smooth(duration: 0.3)), value: openStacks)
            .sensoryFeedback(.selection, trigger: only)
        } else if case let .offline(reason, _) = model.state {
            OfflineView(reason: reason)
        } else if model.sync.has("work") || !s.chatsLoaded {
            ProgressView().controlSize(.large).tint(theme.muted)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(theme.ground)
        } else {
            ContentUnavailableView {
                Label("Update Lantern on your Mac", systemImage: "arrow.down.circle")
            } description: {
                Text("Your work shows here once your Mac's Lantern knows how to send it.")
            }
            .background(theme.ground)
        }
    }

    /// The projects over the page: All, then each with how much is open in it.
    private func chips(_ board: WorkBoard) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                chip("All", count: nil, on: board.only == nil) { only = nil }
                ForEach(board.projects, id: \.name) { p in
                    chip(p.name, count: p.open, on: board.only == p.name) { only = p.name }
                }
            }
            .padding(.horizontal, 16)
        }
        .padding(.horizontal, -16)
        .accessibilityLabel("Project")
    }

    private func chip(_ label: String, count: Int?, on: Bool, pick: @escaping () -> Void) -> some View {
        Button(action: pick) {
            HStack(spacing: 5) {
                Text(label)
                    .fontWeight(on ? .semibold : .regular)
                    .foregroundStyle(on ? theme.accentInk : theme.ink)
                if let count {
                    Text("\(count)").monospacedDigit().foregroundStyle(theme.ink2)
                }
            }
            .font(.lantern(.callout))
            .padding(.horizontal, 14)
            .frame(minHeight: 34)
            .background(on ? theme.accentSoft : theme.surface, in: Capsule())
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(count.map { "\(label), \($0) open" } ?? "All projects")
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    /// A section: its name and how many, then its rows on a card with hairlines between them.
    private func section(_ title: String, count: Int, tint: Color, @ViewBuilder rows: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(title).font(.lantern(.heading)).foregroundStyle(theme.ink)
                Text("\(count)").font(.lantern(.heading)).monospacedDigit().foregroundStyle(tint)
            }
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isHeader)
            WorkCard { rows() }
        }
    }

    /// Shipped work, folded into one line until it is opened.
    private func shipped(_ board: WorkBoard, issues: Bool, now: Int) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Button { showShipped.toggle() } label: {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text("Shipped").font(.lantern(.heading)).foregroundStyle(theme.ink2)
                    Text("\(board.done.count)").font(.lantern(.heading)).monospacedDigit().foregroundStyle(theme.faint)
                    Spacer()
                    Image(systemName: "chevron.down")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(theme.muted)
                        .rotationEffect(.degrees(showShipped ? 0 : -90))
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Shipped, \(board.done.count)")
            .accessibilityValue(showShipped ? "Open" : "Closed")
            .sensoryFeedback(.selection, trigger: showShipped)
            if showShipped {
                WorkCard {
                    ForEach(board.done, id: \.key) { i in
                        WorkRow(item: i, only: board.only, issues: issues, now: now, withStep: false, steps: steps, open: show)
                    }
                }
                .transition(.opacity)
            }
        }
    }

    /// What one project has merged and waiting for a release, with its release step's button.
    private func readyRow(_ r: WorkReady) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("\(r.items.count) merged in \(r.repo)")
                        .font(.lantern(.body).weight(.semibold))
                        .foregroundStyle(theme.ink)
                    Text("Waiting for a release")
                        .font(.lantern(.callout))
                        .foregroundStyle(theme.ink2)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityElement(children: .combine)
                .accessibilityLabel("\(r.items.count) merged in \(r.repo), waiting for a release: \(r.items.map(\.title).joined(separator: ", "))")
                if let release = r.release { StepButton(item: release, steps: steps) }
            }
            if let release = r.release { OutcomeLine(item: release, steps: steps) }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
    }

    /// A section's entries: its rows, and each stack as one row led by the pull request that needs you, with a pill that
    /// opens the stack's others in order.
    private func entries(_ list: [WorkEntry], board: WorkBoard, issues: Bool, now: Int, withStep: @escaping (RemoteWorkItem) -> Bool) -> some View {
        ForEach(list) { entry in
            switch entry {
            case let .item(i):
                WorkRow(item: i, only: board.only, issues: issues, now: now, withStep: withStep(i), steps: steps, open: show)
            case let .stack(key, items):
                let lead = stackLead(items)
                WorkRow(item: lead, only: board.only, issues: issues, now: now, withStep: withStep(lead), steps: steps, open: show) {
                    StackLines(items: items, lead: lead, open: Binding(get: { openStacks.contains(key) }, set: { on in
                        if on { openStacks.insert(key) } else { openStacks.remove(key) }
                    }), openItem: show)
                }
            }
        }
    }
}

/// The item whose details are open, by key: they follow it as it moves on, and close if it goes.
struct WorkDetailKey: Identifiable, Hashable {
    let id: String
}

/// Rows on the page's card, a hairline between them.
struct WorkCard<Content: View>: View {
    @ViewBuilder var content: Content
    @Environment(\.theme) private var theme

    var body: some View {
        Group(subviews: content) { rows in
            VStack(spacing: 0) {
                ForEach(rows.indices, id: \.self) { i in
                    if i > 0 { Rectangle().fill(theme.line).frame(height: 0.5).padding(.leading, 16) }
                    rows[i]
                }
            }
            .background(theme.surface)
            .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
        }
    }
}

/// One piece of work: its name, its state and where it is, its track, and its step at the right. A tap opens its details.
struct WorkRow<Under: View>: View {
    let item: RemoteWorkItem
    /// The project the page shows, which the line then leaves out.
    let only: String?
    let issues: Bool
    let now: Int
    let withStep: Bool
    let steps: WorkSteps
    let open: (String) -> Void
    @ViewBuilder var under: Under
    @Environment(\.theme) private var theme
    @Environment(\.workPicked) private var picked

    var body: some View {
        let attn = workBucket(item) == .attn
        let hue = theme.hue(item)
        let stacked = !(under is EmptyView)
        let whereAt = [only == item.repo ? nil : item.repo, item.number.map { "#\($0)" }].compactMap(\.self).joined(separator: " ")
        // A stack's place is left out of the line when the stack's pill says it.
        let rest = stacked ? metaUnder(item, now: now, heading: item.repo, chip: true) : lineUnder(item, now: now, heading: item.repo, chip: true)
        let said = [whereAt, rest].filter { !$0.isEmpty }.joined(separator: " · ")
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 8) {
                    Button { open(item.key) } label: {
                        VStack(alignment: .leading, spacing: 6) {
                            VStack(alignment: .leading, spacing: 1) {
                                Text(item.title)
                                    .font(.lantern(.body).weight(.semibold))
                                    .foregroundStyle(theme.ink)
                                    .lineLimit(2)
                                (Text(item.word).foregroundStyle(attn ? theme.words(item) : theme.ink2).fontWeight(attn ? .semibold : .regular)
                                    + Text(said.isEmpty ? "" : " · \(said)").foregroundStyle(theme.ink2))
                                    .font(.lantern(.callout))
                                    .lineLimit(2)
                            }
                            if workBucket(item) != .shipped {
                                WorkTrack(item: item, issues: issues, tint: attn ? hue : nil)
                            }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .rowHover()
                    .accessibilityLabel("\(item.number.map { "#\($0) " } ?? "")\(item.title), \(item.word)\(said.isEmpty ? "" : ", \(said)")")
                    .accessibilityHint("Opens its details")
                }
                // The piece shown beside the list has its step there: one button for it on the screen.
                if withStep, picked != item.key { StepButton(item: item, steps: steps) }
            }
            // A stack's pill and lines take the row's whole width, under its button.
            under
            OutcomeLine(item: item, steps: steps)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .background(picked == item.key ? theme.raised : .clear)
        .accessibilityAddTraits(picked == item.key ? .isSelected : [])
    }
}

extension WorkRow where Under == EmptyView {
    init(item: RemoteWorkItem, only: String?, issues: Bool, now: Int, withStep: Bool, steps: WorkSteps, open: @escaping (String) -> Void) {
        self.init(item: item, only: only, issues: issues, now: now, withStep: withStep, steps: steps, open: open) { EmptyView() }
    }
}

/// A step's button: saffron when it is yours to decide, raised when a chat does it, amber-outlined when it goes around a rule.
/// On a row it says the step's first word; on its details (`big`) the whole of it, across the sheet.
struct StepButton: View {
    let item: RemoteWorkItem
    let steps: WorkSteps
    var big = false
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        if let next = item.next, !(steps.outcome(item).map { !$0.bad } ?? false) {
            let busy = steps.busy == item.key
            let hue = theme.hue(item)
            let words = busy ? "Asking your Mac…" : big ? String(next.button.trimmingSuffix("…")) : shortStep(next.button)
            Button { Task { await steps.run(item, sync: model.sync) } } label: {
                Text(words)
                    .font(big ? .lantern(.body).weight(.semibold) : .lantern(.callout).weight(.semibold))
                    .foregroundStyle(next.warn ? hue : next.yours || big ? theme.onAccent : theme.ink)
                    .lineLimit(1)
                    .padding(.horizontal, big ? 16 : 14)
                    .frame(maxWidth: big ? .infinity : nil, minHeight: big ? 52 : 36)
                    .background {
                        if next.warn {
                            Capsule().fill(hue.opacity(0.13)).overlay(Capsule().strokeBorder(hue, lineWidth: 1))
                        } else if next.yours || big {
                            Capsule().fill(theme.accent)
                        } else {
                            Capsule().fill(scheme == .dark ? Color(hex: "#7676803d") : theme.raised)
                        }
                    }
                    .contentShape(Capsule())
            }
            .buttonStyle(.plain)
            .disabled(busy)
            .opacity(busy ? 0.5 : 1)
            .fixedSize(horizontal: !big, vertical: false)
            .sensoryFeedback(.selection, trigger: busy)
            .accessibilityLabel("\(next.what) \(item.number.map { "#\($0)" } ?? item.title)")
            .accessibilityHint(next.warn ? "Asks a chat to merge it past the required review; it asks you before anything happens"
                : next.yours ? "Asks a chat to get it ready; it asks you before anything happens" : "Sends this to a chat on your Mac")
        }
    }
}

/// What became of a step asked for, under its row.
struct OutcomeLine: View {
    let item: RemoteWorkItem
    let steps: WorkSteps
    @Environment(\.theme) private var theme

    var body: some View {
        if let out = steps.outcome(item) {
            Text(out.text)
                .font(.lantern(.footnote))
                .foregroundStyle(out.bad ? theme.del : theme.done)
                .fixedSize(horizontal: false, vertical: true)
                .transition(.opacity)
                .accessibilityAddTraits(.updatesFrequently)
        }
    }
}

/// A stack's pill under the row that leads it: a dot a pull request in its state's colour (the one leading ringed), and how
/// many are in the stack. Opened, its pull requests in order, bottom first, each with its numbered dot.
struct StackLines: View {
    let items: [RemoteWorkItem]
    let lead: RemoteWorkItem
    @Binding var open: Bool
    let openItem: (String) -> Void
    @Environment(\.theme) private var theme
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let of = items.first?.stack?.of ?? items.count
        VStack(alignment: .leading, spacing: 4) {
            Button { open.toggle() } label: {
                HStack(spacing: 8) {
                    HStack(spacing: 4) {
                        ForEach(items, id: \.key) { o in
                            let hue = theme.hue(o)
                            if o.key == lead.key {
                                Circle().strokeBorder(hue, lineWidth: 1.5).frame(width: 14, height: 14)
                                    .overlay(Circle().fill(hue).frame(width: 8, height: 8))
                                    .padding(-3)
                            } else {
                                Circle().fill(hue).frame(width: 8, height: 8)
                            }
                        }
                    }
                    Text("\(of) in a stack")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(theme.ink2)
                    Image(systemName: "chevron.down")
                        .font(.system(size: 9, weight: .bold))
                        .foregroundStyle(theme.ink2)
                        .rotationEffect(.degrees(open ? 0 : -90))
                }
                .padding(.leading, 8)
                .padding(.trailing, 10)
                .frame(height: 26)
                .background(scheme == .dark ? Color(hex: "#7676803d") : theme.raised, in: Capsule())
                .contentShape(Capsule())
            }
            .buttonStyle(.plain)
            .sensoryFeedback(.selection, trigger: open)
            .accessibilityLabel("\(of) in a stack\(items.count < of ? ", \(items.count) open" : ""), \(open ? "hide" : "show") the others")
            if open {
                VStack(spacing: 0) {
                    ForEach(Array(items.enumerated()), id: \.element.key) { n, o in
                        if n > 0 { Rectangle().fill(theme.line).frame(height: 0.5) }
                        line(o, n: n)
                    }
                }
                .padding(.top, 6)
                .overlay(alignment: .top) { Rectangle().fill(theme.line).frame(height: 0.5).padding(.top, 6) }
                .transition(.opacity)
                .accessibilityLabel("The stack, in order")
            }
        }
    }

    @ViewBuilder
    private func line(_ o: RemoteWorkItem, n: Int) -> some View {
        let me = o.key == lead.key
        let hue = theme.hue(o)
        let pos = o.stack?.pos ?? n + 1
        let row = HStack(spacing: 10) {
            ZStack {
                Circle().fill(me ? hue : .clear)
                Circle().strokeBorder(me ? hue : theme.muted, lineWidth: 1.5)
                Text("\(pos)").font(.system(size: 11, weight: .semibold)).monospacedDigit()
                    .foregroundStyle(me ? theme.onAccent : theme.ink2)
            }
            .frame(width: 20, height: 20)
            Text(o.title)
                .font(.lantern(.callout).weight(.semibold))
                .foregroundStyle(theme.ink)
                .lineLimit(1)
                .frame(maxWidth: .infinity, alignment: .leading)
            Text(me ? "this one" : o.word)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(me ? theme.muted : theme.words(o))
        }
        .frame(minHeight: 44)
        .contentShape(Rectangle())
        if me {
            row
        } else {
            Button { openItem(o.key) } label: { row }
                .buttonStyle(.plain)
                .accessibilityLabel("\(pos). \(o.number.map { "#\($0) " } ?? "")\(o.title), \(o.word)")
                .accessibilityHint("Opens its details")
        }
    }
}

extension String {
    /// The string without `suffix` at its end, when it ends with it.
    func trimmingSuffix(_ suffix: String) -> Substring {
        hasSuffix(suffix) ? dropLast(suffix.count) : Substring(self)
    }
}
