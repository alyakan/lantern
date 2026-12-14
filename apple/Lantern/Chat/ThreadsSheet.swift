import LanternProtocol
import LanternStore
import LanternView
import SwiftUI

/// Over a chat's message box, as on the Mac: in a chat with threads, one slim line saying how they stand ("3 threads · 1 needs
/// you · 2 working") that opens them in a half sheet. Nothing otherwise (a thread is on top of its chat, so Back is its way back).
struct ThreadsLine: View {
    let slot: String
    /// Opens a thread on top of this chat.
    let openThread: (String) -> Void
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    #if DEBUG
        @State private var open = Fixture.at == "threads-open" || Fixture.at?.hasPrefix("coordinator-") == true
    #else
        @State private var open = false
    #endif
    /// The thread picked in the sheet: it slides in once the sheet is down, so the two moves don't overlap.
    @State private var picked: String?

    var body: some View {
        let s = model.sync.state
        let now = Int(Date().timeIntervalSince1970 * 1000)
        let threads = threadsOf(s.chats, lead: slot, now: now, workingSince: s.workingSince)
        // A coordinator stands for its project, so the chats beside it (a routine's) are listed here too.
        let others = otherChatsOf(s.chats, coordinator: slot, now: now, workingSince: s.workingSince)
        if threads != nil || !others.isEmpty {
            let text = threads?.line ?? otherChatsLine(others.count)
            Button { open = true } label: { line(text: text, needsYou: (threads?.needsYou ?? 0) > 0) }
                .buttonStyle(.plain)
                .accessibilityLabel("Threads, \(text)")
                .accessibilityHint(others.isEmpty ? "Lists this chat's threads" : "Lists this chat's threads and the other chats in this project")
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
                }
                .padding(.horizontal, 12)
                .padding(.bottom, 6)
                .transition(.opacity)
        }
    }

    /// The slim line: a mark, how they stand, and a chevron up.
    private func line(text: String, needsYou: Bool) -> some View {
        HStack(spacing: 8) {
            Image(systemName: "square.stack")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(needsYou ? theme.accentInk : theme.ink2)
            Text(text)
                .font(.lantern(.callout).weight(.semibold))
                .foregroundStyle(theme.ink)
                .lineLimit(1)
            Spacer(minLength: 6)
            Image(systemName: "chevron.up")
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(theme.faint)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 11)
        .contentShape(Rectangle())
        .background(theme.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(theme.line, lineWidth: 0.5))
    }
}

/// A chat's threads in a half sheet, grouped as the Mac's list is: Waiting on you, Working, Idle. A tap opens one on top of this
/// chat.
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
    #else
        @State private var showResolved = false
    #endif
    @State private var problem: String?

    var body: some View {
        if let column {
            TimelineView(.periodic(from: .now, by: 30)) { context in
                list(now: Int(context.date.timeIntervalSince1970 * 1000))
            }
            .background(theme.ground)
            .navigationTitle(column)
            .toolbarTitleDisplayMode(.large)
        } else {
            sheet
        }
    }

    private var sheet: some View {
        NavigationStack {
            TimelineView(.periodic(from: .now, by: 30)) { context in
                list(now: Int(context.date.timeIntervalSince1970 * 1000))
            }
            .navigationTitle("Threads")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                }
            }
            .tint(theme.ink)
        }
    }

    @ViewBuilder
    private func list(now: Int) -> some View {
        let s = model.sync.state
        let threads = threadsOf(s.chats, lead: slot, now: now, workingSince: s.workingSince)
        let others = otherChatsOf(s.chats, coordinator: slot, now: now, workingSince: s.workingSince)
        if threads != nil || !others.isEmpty {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    if let threads {
                        ForEach(threads.groups) { group($0) }
                        if !threads.resolved.isEmpty { resolvedFold(threads.resolved) }
                    }
                    if !others.isEmpty {
                        VStack(alignment: .leading, spacing: 8) {
                            Eyebrow("Other chats · \(others.count)")
                            card(others, threads: false)
                        }
                    }
                    if let problem {
                        Label(problem, systemImage: "exclamationmark.triangle.fill")
                            .font(.lantern(.footnote))
                            .foregroundStyle(theme.del)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 4)
                .padding(.bottom, 24)
            }
            .animation(.smooth(duration: 0.3), value: threads)
            .animation(.smooth(duration: 0.3), value: others)
            .animation(.smooth(duration: 0.3), value: showResolved)
        } else {
            ContentUnavailableView("No threads", systemImage: "square.stack",
                                   description: Text("Threads this chat starts show here."))
        }
    }

    private func group(_ g: ThreadGroup) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Eyebrow("\(g.title) · \(g.rows.count)")
            card(g.rows)
        }
    }

    private func card(_ rows: [ThreadEntry], threads: Bool = true) -> some View {
        VStack(spacing: 0) {
            ForEach(Array(rows.enumerated()), id: \.element.id) { n, e in
                if n > 0 { Rectangle().fill(theme.line).frame(height: 0.5).padding(.leading, 34) }
                row(e, resolvable: threads)
            }
        }
        .sheetCard()
    }

    /// The threads marked done: one line saying how many, which opens them.
    private func resolvedFold(_ rows: [ThreadEntry]) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Button { showResolved.toggle() } label: {
                HStack(spacing: 8) {
                    Text("Resolved · \(rows.count)")
                        .font(.lantern(.callout).weight(.semibold))
                        .foregroundStyle(theme.ink2)
                    Spacer(minLength: 6)
                    Image(systemName: "chevron.right")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(theme.faint)
                        .rotationEffect(.degrees(showResolved ? 90 : 0))
                }
                .padding(.horizontal, 14)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
                .sheetCard()
            }
            .buttonStyle(.plain)
            .accessibilityHint(showResolved ? "Folds the resolved threads away" : "Shows the resolved threads")
            if showResolved { card(rows) }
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

    /// `resolvable`: a thread of this chat (a chat beside it can't be marked resolved).
    private func row(_ e: ThreadEntry, resolvable: Bool) -> some View {
        Button { pick(e.slot) } label: {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                dot(e)
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        Text(e.title)
                            .font(.lantern(.body).weight(.semibold))
                            .foregroundStyle(theme.ink)
                            .lineLimit(1)
                        if let role = e.role {
                            Text(role).font(.lantern(.caption)).foregroundStyle(theme.muted).lineLimit(1)
                        }
                        Spacer(minLength: 4)
                        Text(e.readyToMerge && !e.resolved ? "Ready to merge" : e.when.map { "\(e.label) · \($0)" } ?? e.label)
                            .font(.lantern(.caption).monospacedDigit())
                            .foregroundStyle(e.readyToMerge && !e.resolved ? theme.done : e.status == .needsYou && !e.resolved ? theme.accentInk : theme.faint)
                    }
                    if let line = e.line {
                        Text(line)
                            .font(.lantern(.callout))
                            .foregroundStyle(theme.ink2)
                            .lineLimit(2)
                    }
                }
                Image(systemName: "chevron.right")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(theme.faint)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 11)
            .frame(minHeight: 52)
            .contentShape(Rectangle())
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
        .accessibilityHint("Opens this thread")
        .accessibilityAction(named: e.resolved ? "Reopen" : "Resolve") { if mayResolve, resolvable { resolve(e, !e.resolved) } }
    }

    @ViewBuilder
    private func dot(_ e: ThreadEntry) -> some View {
        if e.resolved {
            Image(systemName: "checkmark")
                .font(.system(size: 9, weight: .bold))
                .foregroundStyle(theme.faint)
                .frame(width: 9, height: 9)
        } else if e.readyToMerge, e.status != .working {
            Circle().fill(theme.done).frame(width: 8, height: 8)
        } else {
            dot(e.status)
        }
    }

    @ViewBuilder
    private func dot(_ status: ChatStatus) -> some View {
        switch status {
        case .needsYou: Circle().fill(theme.accent).frame(width: 8, height: 8)
        case .working: WorkingDot(color: theme.working)
        default: Circle().fill(theme.faint.opacity(0.6)).frame(width: 8, height: 8)
        }
    }
}
