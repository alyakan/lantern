import LanternProtocol
import LanternStore
import LanternView
import SwiftUI

/// Over a chat's message box, as on the Mac: in a chat with threads, one slim line saying how they stand ("3 threads · 1 needs
/// you · 2 working") that opens them in a half sheet; in a thread, the way back to the chat that started it. Nothing otherwise.
struct ThreadsLine: View {
    let slot: String
    /// Opens another chat in this one's place.
    let switchTo: (String) -> Void
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    #if DEBUG
        @State private var open = Fixture.at == "threads-open"
    #else
        @State private var open = false
    #endif

    var body: some View {
        let s = model.sync.state
        if let threads = threadsOf(s.chats, lead: slot, now: Int(Date().timeIntervalSince1970 * 1000), workingSince: s.workingSince) {
            Button { open = true } label: { line(threads) }
                .buttonStyle(.plain)
                .accessibilityLabel("Threads, \(threads.line)")
                .accessibilityHint("Lists this chat's threads")
                .sheet(isPresented: $open) {
                    ThreadsSheet(slot: slot) { picked in
                        open = false
                        switchTo(picked)
                    }
                    .themed()
                    .environment(model)
                    .presentationDetents([.medium, .large])
                }
                .padding(.horizontal, 12)
                .padding(.bottom, 6)
                .transition(.opacity)
        } else if let parent = threadParentOf(s.chats, slot: slot) {
            Button { switchTo(parent.slot) } label: { back(parent) }
                .buttonStyle(.plain)
                .accessibilityLabel("Back to \(parent.title)")
                .accessibilityHint("Opens the chat that started this thread")
                .padding(.horizontal, 12)
                .padding(.bottom, 6)
                .transition(.opacity)
        }
    }

    /// The slim line: a mark, how they stand, and a chevron up.
    private func line(_ t: ChatThreads) -> some View {
        HStack(spacing: 8) {
            Image(systemName: "square.stack")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(t.needsYou > 0 ? theme.accentInk : theme.ink2)
            Text(t.line)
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

    /// The way back: a chevron and "from <chat>", quiet, at the left.
    private func back(_ parent: ThreadParent) -> some View {
        HStack(spacing: 6) {
            Image(systemName: "chevron.left")
                .font(.system(size: 12, weight: .semibold))
            Text("from \(parent.title)")
                .font(.lantern(.footnote).weight(.semibold))
                .lineLimit(1)
        }
        .foregroundStyle(theme.ink2)
        .padding(.horizontal, 12)
        .padding(.vertical, 7)
        .background(theme.surface, in: Capsule())
        .overlay(Capsule().stroke(theme.line, lineWidth: 0.5))
        .contentShape(Capsule())
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// A chat's threads in a half sheet, grouped as the Mac's list is: Waiting on you, Working, Idle. A tap opens one in this chat's
/// place.
struct ThreadsSheet: View {
    let slot: String
    let pick: (String) -> Void
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss

    var body: some View {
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
        if let threads = threadsOf(s.chats, lead: slot, now: now, workingSince: s.workingSince) {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    ForEach(threads.groups) { group($0) }
                }
                .padding(.horizontal, 16)
                .padding(.top, 4)
                .padding(.bottom, 24)
            }
            .animation(.smooth(duration: 0.3), value: threads)
        } else {
            ContentUnavailableView("No threads", systemImage: "square.stack",
                                   description: Text("Threads this chat starts show here."))
        }
    }

    private func group(_ g: ThreadGroup) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Eyebrow("\(g.title) · \(g.rows.count)")
            VStack(spacing: 0) {
                ForEach(Array(g.rows.enumerated()), id: \.element.id) { n, e in
                    if n > 0 { Rectangle().fill(theme.line).frame(height: 0.5).padding(.leading, 34) }
                    row(e)
                }
            }
            .sheetCard()
        }
    }

    private func row(_ e: ThreadEntry) -> some View {
        Button { pick(e.slot) } label: {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                dot(e.status)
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
                        Text(e.when.map { "\(e.label) · \($0)" } ?? e.label)
                            .font(.lantern(.caption).monospacedDigit())
                            .foregroundStyle(e.status == .needsYou ? theme.accentInk : theme.faint)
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
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens this thread")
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
