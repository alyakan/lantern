import LanternProtocol
import LanternView
import SwiftUI

/// What a new chat runs on, in a sheet that stays open: the agent, its models and the effort. Each tap shows its result at once,
/// and another agent swaps what is under it where it stands. What is seldom changed (its other models, the account, presets, Cards) is
/// a page further. What has nothing to choose isn't drawn (LanternView's newChatPanel says what there is).
struct RunsOnSheet: View {
    let panel: NewChatPanel
    /// Chat or Cards; nil on a Mac that can't start one on Cards.
    var workflow: Binding<RemoteWorkflow>?
    /// What was chosen a page further, named on its row.
    let further: String?
    let choose: (NewChatPick) -> Void
    #if DEBUG
        @State private var path: [Further] = Fixture.requested == .newchat && Fixture.at == "runs-more" ? [Further()] : []
    #else
        @State private var path: [Further] = []
    #endif
    @State private var height: CGFloat = 420
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var textSize

    private var onPad: Bool { UIDevice.current.userInterfaceIdiom == .pad }

    var body: some View {
        NavigationStack(path: $path) {
            ScrollView {
                VStack(spacing: 16) {
                    agents
                    // Another model chosen a page further has its row here too, ticked.
                    SettingsGroup { ChoiceRows(rows: panel.models + panel.older.filter(\.selected), choose: choose) }
                    if !panel.efforts.isEmpty || hasMore {
                        SettingsGroup {
                            if !panel.efforts.isEmpty { MenuRow(title: "Effort", rows: panel.efforts, choose: choose) }
                            if hasMore { moreRow }
                        }
                    }
                    if let note = panel.note {
                        Text(note)
                            .font(.lantern(.footnote))
                            .foregroundStyle(theme.muted)
                            .padding(.horizontal, 6)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 8)
                .padding(.bottom, 16)
                // As tall as what is in it. It grows for an agent with more to choose, and never shrinks under the finger.
                .onGeometryChange(for: CGSize.self) { $0.size } action: { size in
                    // Not from a pass before the sheet has its width, when every line wraps.
                    if size.width > 280 { height = max(height, size.height + 64) }
                }
            }
            .scrollBounceBehavior(.basedOnSize)
            .navigationTitle("Runs on")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { finish }
            .navigationDestination(for: Further.self) { _ in
                FurtherChoices(panel: panel, workflow: workflow, choose: choose).toolbar { finish }
            }
        }
        .sensoryFeedback(.selection, trigger: chosen)
        // The page further is longer: it can be pulled up.
        .presentationDetents(textSize.isAccessibilitySize ? [.large] : path.isEmpty ? [.height(height)] : [.height(height), .large])
        .presentationDragIndicator(path.isEmpty ? .hidden : .visible)
        .frame(width: onPad ? 380 : nil, height: onPad ? min(height, 620) : nil)
    }

    private struct Further: Hashable {}

    private var finish: some ToolbarContent {
        ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
    }

    /// Two or three agents side by side, all in sight; more of them in a menu, where their names keep their room.
    @ViewBuilder private var agents: some View {
        let rows = panel.agents
        if (2 ... 3).contains(rows.count), !rows.contains(where: { $0.pick == .agent(nil) }), !textSize.isAccessibilitySize {
            Picker("Agent", selection: picked(rows, choose)) {
                ForEach(rows, id: \.pick) { Text($0.title).tag($0.pick as NewChatPick?) }
            }
            .pickerStyle(.segmented)
            .controlSize(.large)
        } else if !rows.isEmpty {
            SettingsGroup { MenuRow(title: "Agent", rows: rows, choose: choose) }
        }
    }

    private var hasMore: Bool { !panel.older.isEmpty || !panel.accounts.isEmpty || !panel.presets.isEmpty || workflow != nil }

    private var moreRow: some View {
        NavigationLink(value: Further()) {
            ValueLine(title: "More options", value: further, symbol: "chevron.right")
        }
        .buttonStyle(.plain)
    }

    /// What is ticked now, for the tap's feedback.
    private var chosen: [NewChatPick] {
        (panel.agents + panel.accounts + panel.models + panel.older + panel.presets + panel.efforts).filter(\.selected).map(\.pick)
    }
}

/// The page further: what is seldom changed for one chat.
private struct FurtherChoices: View {
    let panel: NewChatPanel
    var workflow: Binding<RemoteWorkflow>?
    let choose: (NewChatPick) -> Void
    @Environment(\.theme) private var theme

    var body: some View {
        ScrollView {
            VStack(spacing: 22) {
                if let workflow {
                    SettingsGroup(footer: "A deck of short cards for each stage of the work. You mark them and send the deck back.") {
                        Toggle("Work in cards", isOn: Binding(get: { workflow.wrappedValue == .steps }, set: { workflow.wrappedValue = $0 ? .steps : .chat }))
                            .font(.lantern(.body))
                            .foregroundStyle(theme.ink)
                            .tint(theme.accent)
                            .settingsRow()
                    }
                }
                SettingsGroup(label: "Claude account") { ChoiceRows(rows: panel.accounts, choose: choose) }
                SettingsGroup(label: "Presets", footer: "A model for each role, as set on your Mac.") { ChoiceRows(rows: panel.presets, choose: choose) }
                SettingsGroup(label: "Other models") { ChoiceRows(rows: panel.older, choose: choose) }
            }
            .padding(.horizontal, 16)
            .padding(.top, 8)
            .padding(.bottom, 24)
        }
        .navigationTitle("More options")
        .navigationBarTitleDisplayMode(.inline)
    }
}

/// The one ticked, for a picker; a pick of another is a tap on its row.
private func picked(_ rows: [NewChatRow], _ choose: @escaping (NewChatPick) -> Void) -> Binding<NewChatPick?> {
    Binding(get: { rows.first(where: \.selected)?.pick }, set: { if let pick = $0 { choose(pick) } })
}

/// Rows of which one is ticked.
private struct ChoiceRows: View {
    let rows: [NewChatRow]
    let choose: (NewChatPick) -> Void
    @Environment(\.theme) private var theme

    var body: some View {
        ForEach(rows, id: \.pick) { row in
            Button { choose(row.pick) } label: {
                HStack(spacing: 12) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(row.title).font(.lantern(.body)).foregroundStyle(theme.ink)
                        if let detail = row.detail {
                            Text(detail).font(.lantern(.footnote)).foregroundStyle(theme.muted)
                        }
                    }
                    .multilineTextAlignment(.leading)
                    Spacer(minLength: 8)
                    if row.selected {
                        Image(systemName: "checkmark")
                            .font(.body.weight(.semibold))
                            .foregroundStyle(theme.accentInk)
                            .accessibilityHidden(true)
                    }
                }
                .settingsRow()
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(row.selected ? .isSelected : [])
        }
    }
}

/// One choice as a row: what is chosen at its end, the rest in a menu from it.
private struct MenuRow: View {
    let title: String
    let rows: [NewChatRow]
    let choose: (NewChatPick) -> Void

    var body: some View {
        let now = rows.first(where: \.selected)?.title ?? ""
        Menu {
            Picker(title, selection: picked(rows, choose)) {
                ForEach(rows, id: \.pick) { Text($0.title).tag($0.pick as NewChatPick?) }
            }
            .pickerStyle(.inline)
        } label: {
            ValueLine(title: title, value: now, symbol: "chevron.up.chevron.down")
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(title): \(now)")
    }
}

/// A row that opens something: its name, what is chosen at its end (under it at the largest text), and how it opens.
private struct ValueLine: View {
    let title: String
    let value: String?
    let symbol: String
    @Environment(\.theme) private var theme
    @Environment(\.dynamicTypeSize) private var textSize

    var body: some View {
        let stacked = textSize.isAccessibilitySize
        let words = stacked ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2)) : AnyLayout(HStackLayout(spacing: 8))
        HStack(spacing: 6) {
            words {
                Text(title).foregroundStyle(theme.ink)
                if !stacked { Spacer(minLength: 8) }
                if let value, !value.isEmpty { Text(value).foregroundStyle(theme.muted).lineLimit(stacked ? 2 : 1) }
            }
            if stacked { Spacer(minLength: 8) }
            Image(systemName: symbol).font(.footnote.weight(.semibold)).foregroundStyle(theme.faint)
        }
        .font(.lantern(.body))
        .settingsRow()
    }
}
