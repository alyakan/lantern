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
    #if DEBUG
        @State private var open = Fixture.at == "threads-open" || Fixture.at?.hasPrefix("coordinator-") == true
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
                    .presentationDetents([.medium, .large])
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
            .glassEffect(.regular.interactive(), in: Circle())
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

/// A chat's threads in a half sheet, as Claude's projects show them: Threads and Suggested, the threads grouped by what they need
/// (Waiting on you, Ready to merge, Working, Idle), a card each with the one thing to do, and Resolved folded at the foot. A tap
/// opens one on top of this chat.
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
        @State private var tab: Tab = Fixture.at == "coordinator-suggested" ? .suggested : .threads
    #else
        @State private var showResolved = false
        @State private var tab: Tab = .threads
    #endif
    @State private var problem: String?
    /// What the user just set the approvals switch to, until the Mac's list says so too.
    @State private var approvalsAsked: Bool?
    /// The full note of the approvals switch is folded away until the user taps its info button.
    @State private var showApprovalsNote = false

    enum Tab { case threads, suggested }

    var body: some View {
        if let column {
            TimelineView(.periodic(from: .now, by: 30)) { context in
                content(now: Int(context.date.timeIntervalSince1970 * 1000))
            }
            .background(theme.ground)
            .navigationTitle(column)
            .toolbarTitleDisplayMode(.large)
        } else {
            VStack(spacing: 14) {
                HStack(spacing: 10) {
                    Text("Threads")
                        .font(.system(size: 20, weight: .bold))
                        .foregroundStyle(theme.ink)
                        .accessibilityAddTraits(.isHeader)
                    Spacer(minLength: 6)
                    Button("Close") { dismiss() }
                        .font(.lantern(.callout).weight(.medium))
                        .foregroundStyle(theme.ink)
                        .padding(.horizontal, 14)
                        .frame(height: 32)
                        .background(theme.raised, in: Capsule())
                        .buttonStyle(.plain)
                }
                .padding(.horizontal, 16)
                .padding(.top, 18)
                TimelineView(.periodic(from: .now, by: 30)) { context in
                    content(now: Int(context.date.timeIntervalSince1970 * 1000))
                }
            }
            .background(theme.surface)
            .presentationDragIndicator(.visible)
        }
    }

    @ViewBuilder
    private func content(now: Int) -> some View {
        let s = model.sync.state
        let threads = threadsOf(s.chats, lead: slot, now: now, workingSince: s.workingSince, waiting: s.waiting)
        let others = otherChatsOf(s.chats, coordinator: slot, now: now, workingSince: s.workingSince)
        let suggested = suggestionsOf(s.chats, lead: slot)
        VStack(spacing: 14) {
            if !suggested.isEmpty { tabs(suggested: suggested.count).padding(.horizontal, 16) }
            if tab == .suggested, !suggested.isEmpty {
                ScrollView {
                    SuggestedCard(slot: slot, inSheet: true)
                        .padding(.horizontal, 16)
                        .padding(.bottom, 24)
                }
            } else if threads != nil || !others.isEmpty {
                ScrollView {
                    VStack(alignment: .leading, spacing: 16) {
                        if let threads {
                            ForEach(threads.groups) { group($0) }
                            if !threads.resolved.isEmpty { resolvedFold(threads.resolved) }
                        }
                        if !others.isEmpty {
                            VStack(alignment: .leading, spacing: 6) {
                                groupTitle("Other chats", dot: theme.faint.opacity(0.6))
                                ForEach(others) { card($0, resolvable: false) }
                            }
                        }
                        if let problem {
                            Label(problem, systemImage: "exclamationmark.triangle.fill")
                                .font(.lantern(.footnote))
                                .foregroundStyle(theme.del)
                        }
                    }
                    .padding(.horizontal, 16)
                    .padding(.bottom, 24)
                }
                .animation(.smooth(duration: 0.3), value: threads)
                .animation(.smooth(duration: 0.3), value: others)
                .animation(.smooth(duration: 0.3), value: showResolved)
            } else {
                ContentUnavailableView("No threads yet", systemImage: "square.stack",
                                       description: Text("Ask for work in the chat. The coordinator hands each area of it to a thread of its own."))
            }
            if let approvals = approvalsSwitchOf(s.chats, slot: slot, macHas: model.sync.hasAnswerApprovals) { approvalsRow(approvals) }
        }
        .onChange(of: s.chats.first { $0.slot == slot }?.answersApprovals) { approvalsAsked = nil }
    }

    /// "Answer its threads' approvals": one compact row — a short label, the switch, and a one-line caption under it whose info
    /// button opens the full note. Off until the user turns it on, and only while the chat is on Auto.
    private func approvalsRow(_ a: ApprovalsSwitch) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Toggle(isOn: Binding(get: { approvalsAsked ?? a.on }, set: { setApprovals($0) })) {
                Text("Answer its threads' approvals")
                    .font(.lantern(.callout).weight(.semibold))
                    .foregroundStyle(theme.ink)
                    .lineLimit(1)
                    .minimumScaleFactor(0.85)
            }
            .tint(theme.accent)
            HStack(spacing: 4) {
                Text(a.short)
                    .font(.system(size: 12))
                    .foregroundStyle(a.warns ? theme.accentInk : theme.ink2)
                    .lineLimit(1)
                Button {
                    withAnimation(.smooth(duration: 0.25)) { showApprovalsNote.toggle() }
                } label: {
                    Image(systemName: showApprovalsNote ? "chevron.up.circle" : "info.circle")
                        .font(.system(size: 12))
                        .foregroundStyle(theme.faint)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("What it may allow")
            }
            if showApprovalsNote {
                Text(a.note)
                    .font(.system(size: 12.5))
                    .foregroundStyle(theme.ink2)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.vertical, 10)
        .padding(.horizontal, 12)
        .background(theme.raised.opacity(0.6), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .padding(.horizontal, 16)
        .padding(.bottom, 8)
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

    /// Threads | Suggested, as a saffron segmented control.
    private func tabs(suggested: Int) -> some View {
        HStack(spacing: 2) {
            segment("Threads", count: nil, on: tab == .threads) { tab = .threads }
            segment("Suggested", count: suggested, on: tab == .suggested) { tab = .suggested }
        }
        .padding(2)
        .background(theme.raised.opacity(0.7), in: Capsule())
        .accessibilityElement(children: .contain)
    }

    private func segment(_ title: String, count: Int?, on: Bool, pick: @escaping () -> Void) -> some View {
        Button(action: pick) {
            HStack(spacing: 5) {
                Text(title).fontWeight(on ? .semibold : .regular)
                if let count { Text("\(count)").monospacedDigit().foregroundStyle(theme.accentInk) }
            }
            .font(.lantern(.footnote))
            .foregroundStyle(on ? theme.ink : theme.ink2)
            .frame(maxWidth: .infinity)
            .frame(height: 30)
            .background(on ? theme.accentSoft : .clear, in: Capsule())
            .overlay(Capsule().strokeBorder(on ? theme.accent : .clear, lineWidth: 1.5))
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? [.isSelected, .isButton] : .isButton)
    }

    private func groupTitle(_ title: String, dot: Color) -> some View {
        HStack(spacing: 8) {
            Circle().fill(dot).frame(width: 8, height: 8)
            Text(title).font(.system(size: 12.5, weight: .semibold)).foregroundStyle(theme.ink2)
        }
        .padding(.horizontal, 4)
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

    private func group(_ g: ThreadGroup) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            groupTitle(g.title, dot: dotColor(g.title))
            ForEach(g.rows) { card($0, resolvable: true) }
        }
    }

    /// The threads marked done: one line saying how many, which opens them.
    private func resolvedFold(_ rows: [ThreadEntry]) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Button { showResolved.toggle() } label: {
                HStack(spacing: 8) {
                    Text("Resolved · \(rows.count)")
                        .font(.lantern(.footnote))
                        .foregroundStyle(theme.ink2)
                    Spacer(minLength: 6)
                    Image(systemName: "chevron.right")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(theme.faint)
                        .rotationEffect(.degrees(showResolved ? 90 : 0))
                }
                .padding(.horizontal, 14)
                .frame(height: 40)
                .contentShape(Rectangle())
                .background(theme.raised.opacity(0.6), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            }
            .buttonStyle(.plain)
            .accessibilityHint(showResolved ? "Folds the resolved threads away" : "Shows the resolved threads")
            if showResolved { ForEach(rows) { card($0, resolvable: true) } }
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

    private var mayResolve: Bool {
        #if DEBUG
            if Fixture.requested != nil { return true }
        #endif
        return model.sync.hasCoordinator
    }

    /// What a card says under the thread's name: what it asks, what it is doing and for how long, or what it last said.
    private func sub(_ e: ThreadEntry) -> String? {
        if e.resolved { return e.line }
        if e.status == .needsYou { return e.asks.map { "Asks: \($0)" } ?? e.line ?? "Waiting on you" }
        if e.status == .working { return [e.line ?? "Working", e.when].compactMap(\.self).joined(separator: " · ") }
        return e.line ?? e.label
    }

    /// One thread: its name and what it needs, and its one button (Answer when it waits on you). The card opens it.
    /// `resolvable`: a thread of this chat (a chat beside it can't be marked resolved).
    private func card(_ e: ThreadEntry, resolvable: Bool) -> some View {
        let waits = e.status == .needsYou && !e.resolved
        let ready = e.readyToMerge && !e.resolved && !waits
        return Button { pick(e.slot) } label: {
            HStack(spacing: 10) {
                if e.resolved {
                    Image(systemName: "checkmark").font(.system(size: 10, weight: .bold)).foregroundStyle(theme.faint)
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(e.title)
                        .font(.lantern(.body).weight(.semibold))
                        .foregroundStyle(e.resolved ? theme.ink2 : theme.ink)
                        .lineLimit(1)
                    if let line = sub(e) {
                        Text(line)
                            .font(.system(size: 12.5))
                            .foregroundStyle(theme.ink2)
                            .lineLimit(1)
                    }
                }
                Spacer(minLength: 6)
                if waits {
                    Text("Answer")
                        .font(.lantern(.footnote).weight(.semibold))
                        .foregroundStyle(theme.onAccent)
                        .padding(.horizontal, 14)
                        .frame(height: 32)
                        .background(theme.accent, in: Capsule())
                } else if ready {
                    // The merge itself is approved on the Mac.
                    Text("Merge on the Mac")
                        .font(.lantern(.caption).weight(.medium))
                        .foregroundStyle(theme.done)
                } else {
                    Image(systemName: "chevron.right")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(theme.faint)
                }
            }
            .padding(.leading, 14)
            .padding(.trailing, 12)
            .padding(.vertical, 11)
            .frame(minHeight: 56)
            .contentShape(Rectangle())
            .background(theme.raised, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(waits ? theme.accent.opacity(0.55) : .clear, lineWidth: 1))
        }
        .buttonStyle(.plain)
        .contextMenu {
            if mayResolve, resolvable {
                if e.resolved {
                    Button("Reopen", systemImage: "arrow.uturn.backward") { resolve(e, false) }
                } else {
                    Button("Resolve", systemImage: "checkmark.circle") { resolve(e, true) }
                }
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityHint(waits ? "Opens this thread to answer it" : "Opens this thread")
        .accessibilityAction(named: e.resolved ? "Reopen" : "Resolve") { if mayResolve, resolvable { resolve(e, !e.resolved) } }
    }
}
