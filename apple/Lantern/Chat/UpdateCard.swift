import LanternStore
import LanternView
import SwiftUI

/// A coordinator's update: one sentence, what is done, and what needs you, each line opening the thread it is about. "Read it all"
/// grows the card into a page of all it wrote.
struct UpdateCard: View {
    /// The chat it is in.
    let slot: String
    let row: UpdateRow
    let open: ((String) -> Void)?
    @State private var reading = false
    /// A file the page named, opened once the page has closed: two pages can't stand on the chat at once.
    @State private var link: URL?
    @Namespace private var zoom
    @Environment(AppModel.self) private var model
    @Environment(\.openURL) private var openURL
    @Environment(\.theme) private var theme
    @Environment(\.accessibilityReduceMotion) private var reduceSetting

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(row.headline)
                .font(.lantern(.heading))
                .foregroundStyle(theme.ink)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.bottom, 2)
                .accessibilityAddTraits(.isHeader)
            if !row.done.isEmpty { group("Done", icon: "checkmark.circle.fill", tint: theme.done, lines: row.done) }
            if row.needs.contains(where: { $0.kind != .problem }) {
                group("Needs you", icon: "hand.raised.fill", tint: theme.attn, lines: row.needs, strong: true)
            } else if !row.needs.isEmpty {
                group("Still open", icon: "exclamationmark.triangle.fill", tint: theme.del, lines: row.needs)
            }
            // Its time shares the line that opens the rest, and has its own only when there is no rest.
            if let ended = row.ended, !row.hasWords { FinishedTime(at: ended) }
            if row.hasWords {
                HStack(spacing: 8) {
                    Button { reading = true } label: {
                        HStack(spacing: 5) {
                            Text(row.more > 0 ? "Read it all, \(row.more) more inside" : "Read it all")
                            Image(systemName: "chevron.right")
                                .imageScale(.small)
                        }
                        .font(.lantern(.footnote).weight(.medium))
                        .foregroundStyle(theme.muted)
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    if let ended = row.ended {
                        Spacer(minLength: 0)
                        FinishedTime(at: ended)
                    }
                }
                .padding(.vertical, -8)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .matchedTransitionSource(id: "update", in: zoom)
        .modifier(GrownOutOfBar(shown: $reading, closed: closed) {
            UpdatePage(slot: slot, row: row) { link = $0; reading = false }
                .themed()
                .environment(model)
                .modifier(ZoomOutOfButton(id: "update", namespace: zoom, reduced: Motion.reduced(reduceSetting)))
        })
        #if DEBUG
            .task {
                guard Fixture.updateOpen, row.item.id == "a2" else { return }
                try? await Task.sleep(for: .seconds(1.5))
                reading = true
            }
        #endif
    }

    private func closed() {
        if let link { openURL(link) }
        link = nil
    }

    private func group(_ title: String, icon: String, tint: Color, lines: [UpdateLine], strong: Bool = false) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Label(title, systemImage: icon)
                .font(.lantern(.footnote).weight(.semibold))
                .foregroundStyle(tint)
                .padding(.top, 12)
                .padding(.bottom, 2)
                .accessibilityAddTraits(.isHeader)
            ForEach(Array(lines.enumerated()), id: \.offset) { _, line in
                UpdateLineRow(line: line, warned: strong && line.kind == .problem, open: line.thread.flatMap { name in open.map { open in { open(name) } } })
            }
        }
        .padding(.horizontal, 14)
        .padding(.bottom, 6)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(theme.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(strong ? tint.opacity(0.55) : theme.line, lineWidth: strong ? 1 : 0.5))
        .accessibilityElement(children: .contain)
    }
}

/// All a coordinator wrote in one update, under its one sentence.
struct UpdatePage: View {
    /// The chat it is in.
    let slot: String
    let row: UpdateRow
    /// Closes the page and opens a file the words name.
    let openFile: (URL) -> Void
    @Environment(\.theme) private var theme
    @Environment(\.overApp) private var overApp
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    Text(row.headline)
                        .font(.lantern(.title))
                        .foregroundStyle(theme.ink)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityAddTraits(.isHeader)
                    ReplyView(slot: slot, item: row.item)
                }
                .padding(.horizontal, 20)
                .padding(.vertical, 12)
                // No wider than is easy to read.
                .frame(maxWidth: 680, alignment: .leading)
                .frame(maxWidth: .infinity)
            }
            .background(theme.page(overApp: overApp))
            .environment(\.overChat, true)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    // As the threads' page has it: back to the chat from the whole screen, a cross on an iPad's card.
                    if UIDevice.current.userInterfaceIdiom == .pad {
                        Button("Close", systemImage: "xmark") { dismiss() }
                    } else {
                        Button("Back to the chat", systemImage: "chevron.backward") { dismiss() }
                    }
                }
            }
        }
        .environment(\.openURL, OpenURLAction { url in
            guard FileLink.path(of: url) != nil else { return .systemAction }
            openFile(url)
            return .handled
        })
    }
}

/// The thread's name, then what is said of it, as one line of words; a problem among what needs you has its own sign.
private struct UpdateLineRow: View {
    let line: UpdateLine
    let warned: Bool
    let open: (() -> Void)?
    @Environment(\.theme) private var theme

    var body: some View {
        if let open {
            Button(action: open) { words }
                .buttonStyle(.plain)
                .accessibilityHint("Opens this thread")
        } else {
            words
        }
    }

    private var words: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            if warned {
                Image(systemName: "exclamationmark.triangle.fill")
                    .font(.lantern(.caption))
                    .foregroundStyle(theme.del)
                    .accessibilityLabel("Still open")
            }
            said
                .font(.lantern(.callout))
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
            if open != nil {
                Image(systemName: "chevron.right").font(.system(size: 11, weight: .semibold)).foregroundStyle(theme.faint)
            }
        }
        .padding(.vertical, 6)
        .frame(minHeight: open == nil ? nil : 44)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    private var said: Text {
        guard let thread = line.thread else { return Text(line.text).foregroundStyle(theme.ink) }
        return Text("\(Text(thread).fontWeight(.semibold).foregroundStyle(theme.ink))  \(Text(line.text).foregroundStyle(theme.ink2))")
    }
}
