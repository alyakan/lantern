import LanternProtocol
import LanternStore
import LanternView
import SwiftUI

/// A piece of work's details: its state in its colour, its name, where it is, its track with each stage named, its facts
/// (branch, stack, feature, now, and the chat on its branch, which opens), its pages, and its step's big button at the foot.
/// It follows the item as it moves on, and closes if it goes.
struct WorkDetailsSheet: View {
    let key: String
    let steps: WorkSteps
    let openChat: (String) -> Void
    /// It stands beside the list (an iPad), so there is nothing to close.
    var beside = false
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @Environment(\.onPage) private var onPage

    var body: some View {
        let work = model.sync.state.work
        NavigationStack {
            Group {
                if let item = work?.items.first(where: { $0.key == key }) {
                    content(item, issues: work?.issues == true || item.issue != nil, now: Int(Date().timeIntervalSince1970 * 1000))
                } else {
                    ContentUnavailableView("It moved on", systemImage: "checkmark.circle", description: Text("This piece of work isn't listed any more."))
                }
            }
            .toolbar {
                if !beside {
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Done") { dismiss() }
                    }
                }
            }
            .tint(theme.ink)
        }
    }

    private func content(_ item: RemoteWorkItem, issues: Bool, now: Int) -> some View {
        let links = workLinks(item)
        let meta = metaUnder(item, now: now, heading: item.repo)
        return ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                VStack(alignment: .leading, spacing: 3) {
                    Text(item.word)
                        .font(.system(size: 13, weight: .bold))
                        .tracking(0.4)
                        .textCase(.uppercase)
                        .foregroundStyle(theme.words(item))
                    Text(item.title)
                        .font(.lantern(.heading))
                        .foregroundStyle(theme.ink)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityAddTraits(.isHeader)
                    Text([item.repo, item.number.map { "#\($0)" }, item.issue].compactMap(\.self).joined(separator: " · "))
                        .font(.lantern(.callout))
                        .foregroundStyle(theme.ink2)
                }
                WorkTrack(item: item, issues: issues, named: true)
                facts(item, meta: meta)
                // On a page with room to spare the step stands with the rest; on a sheet it stays at the foot (below).
                if beside { step(item) }
                if links.github != nil || links.linear != nil {
                    HStack(spacing: 10) {
                        if let github = links.github, let url = URL(string: github) {
                            pageButton("Pull request", hint: "Opens the pull request on GitHub") { openURL(url) }
                        }
                        if let linear = links.linear, let url = URL(string: linear) {
                            pageButton("Linear issue", hint: "Opens the issue on Linear") { openURL(url) }
                        }
                    }
                }
            }
            .padding(.horizontal, 18)
            .padding(.top, 4)
            .padding(.bottom, 24)
            .frame(maxWidth: 640)
            .frame(maxWidth: .infinity)
        }
        // Its next step stays at the foot, in reach on the half-height sheet too: what it sends, and the one big button.
        // A system bar, not a bare inset: text that scrolls under it fades out instead of running through the caption.
        .scrollEdgeEffectStyle(.hard, for: .bottom)
        .safeAreaBar(edge: .bottom, spacing: 0) {
            if !beside {
                step(item)
                    .padding(.horizontal, 18)
                    .padding(.top, 10)
                    .padding(.bottom, 8)
            }
        }
        .animation(.calm(.smooth(duration: 0.3)), value: steps.outcome(item))
    }

    /// Its next step: what it sends, and the one big button.
    @ViewBuilder private func step(_ item: RemoteWorkItem) -> some View {
        if let next = item.next {
            let named = "\(next.what) \(item.number.map { "#\($0)" } ?? item.title)"
            VStack(spacing: 8) {
                Text(next.yours ? "\(named): a chat gets it ready and asks you first" : "Sends “\(named.prefix(1).lowercased() + named.dropFirst())” to its chat on the Mac")
                    .font(.lantern(.footnote))
                    .foregroundStyle(theme.ink2)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: .infinity)
                OutcomeLine(item: item, steps: steps)
                StepButton(item: item, steps: steps, big: true)
            }
        }
    }

    /// Its facts as rows on a card: branch, stack, feature, the Mac's line, and its chat, which opens.
    private func facts(_ item: RemoteWorkItem, meta: String) -> some View {
        VStack(spacing: 0) {
            let rows: [(String, String, Bool)] = [
                item.branch.map { ("Branch", $0, true) },
                item.stack.map { s in ("Stack", "\(s.pos) of \(s.of)" + (s.on.map { ", under #\($0)" } ?? ""), false) },
                item.feature.map { ("Feature", $0, false) },
                meta.isEmpty ? nil : ("Now", meta, false),
            ].compactMap(\.self)
            ForEach(Array(rows.enumerated()), id: \.offset) { n, row in
                if n > 0 { Rectangle().fill(theme.line).frame(height: 0.5).padding(.leading, 14) }
                HStack(spacing: 12) {
                    Text(row.0).foregroundStyle(theme.ink2)
                    Spacer(minLength: 8)
                    Text(row.1)
                        .font(row.2 ? .lantern(.mono) : .lantern(.callout))
                        .foregroundStyle(theme.ink)
                        .multilineTextAlignment(.trailing)
                }
                .font(.lantern(.callout))
                .settingsRow()
                .accessibilityElement(children: .combine)
            }
            if let chat = item.chat {
                if !rows.isEmpty { Rectangle().fill(theme.line).frame(height: 0.5).padding(.leading, 14) }
                Button { openChat(chat.slot) } label: {
                    HStack(spacing: 8) {
                        Text("Chat").foregroundStyle(theme.ink2)
                        Spacer(minLength: 8)
                        Circle().fill(theme.working).frame(width: 8, height: 8)
                        Text(chat.title).foregroundStyle(theme.ink).lineLimit(1)
                        Image(systemName: "chevron.right")
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(theme.muted)
                    }
                    .font(.lantern(.callout))
                    .settingsRow()
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Open chat")
                .accessibilityHint("Opens “\(chat.title)”, the chat on its branch")
            }
        }
        .sheetCard()
    }

    private func pageButton(_ label: String, hint: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(label)
                .font(.lantern(.callout).weight(.semibold))
                .foregroundStyle(theme.ink)
                .frame(maxWidth: .infinity, minHeight: 44)
                .background(theme.card(onPage: onPage), in: Capsule())
                .overlay(Capsule().strokeBorder(theme.line, lineWidth: 0.5))
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityHint(hint)
    }
}
