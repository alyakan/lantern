import LanternView
import SwiftUI

/// Everything a new chat can be started on, in one place that stays open: the agent, its account, the model, its effort and the
/// presets. Each tap shows its result at once, and another agent swaps what is under it where it stands. What has nothing to
/// choose isn't drawn (LanternView's newChatPanel says what there is).
struct RunsOnChoices: View {
    let panel: NewChatPanel
    let choose: (NewChatPick) -> Void
    @State private var older = false
    @Environment(\.theme) private var theme

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            // The agents' names say what they are: no heading over them, VoiceOver is told.
            if !panel.agents.isEmpty {
                capsules(panel.agents).accessibilityElement(children: .contain).accessibilityLabel("Agent")
            }
            group("Claude account", panel.accounts) { capsules($0) }
            group("Model", panel.models) { models($0) }
            group("Effort", panel.efforts) { capsules($0) }
            group("Presets: a model for each role", panel.presets) { card($0) }
            if let note = panel.note {
                Text(note)
                    .font(.lantern(.footnote))
                    .foregroundStyle(theme.muted)
                    .padding(.horizontal, 4)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .sensoryFeedback(.selection, trigger: chosen)
        // Another agent's older models start folded again.
        .onChange(of: panel.agents.first(where: \.selected)?.pick) { older = false }
    }

    /// What is ticked now, for the tap's feedback.
    private var chosen: [NewChatPick] {
        (panel.agents + panel.accounts + panel.models + panel.older + panel.presets + panel.efforts).filter(\.selected).map(\.pick)
    }

    @ViewBuilder private func group(_ label: String, _ rows: [NewChatRow], @ViewBuilder content: ([NewChatRow]) -> some View) -> some View {
        if !rows.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                Eyebrow(label)
                content(rows)
            }
            .transition(.opacity)
        }
    }

    /// A few short words, side by side, running onto the next line when they don't fit.
    private func capsules(_ rows: [NewChatRow]) -> some View {
        FlowLayout(spacing: 8) {
            ForEach(rows, id: \.pick) { row in
                Button { choose(row.pick) } label: {
                    Text(row.title)
                        .font(.lantern(.callout).weight(.semibold))
                        .foregroundStyle(row.selected ? theme.accentInk : theme.ink)
                        .padding(.horizontal, 16)
                        .padding(.vertical, 8)
                        .frame(minHeight: 44)
                        .background(row.selected ? theme.accentSoft : theme.sheetCard, in: Capsule())
                        .overlay(Capsule().strokeBorder(row.selected ? theme.accent : theme.line, lineWidth: row.selected ? 1.5 : 1))
                        .contentShape(Capsule())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(row.selected ? .isSelected : [])
            }
        }
    }

    /// The usual model and the latest, with the older ones a tap away in the same card.
    private func models(_ rows: [NewChatRow]) -> some View {
        let open = older || panel.older.contains(where: \.selected)
        return VStack(spacing: 0) {
            lines(open ? rows + panel.older : rows)
            if !panel.older.isEmpty, !open {
                hairline
                Button { older = true } label: {
                    HStack {
                        Text("Older models").foregroundStyle(theme.accentInk)
                        Spacer(minLength: 8)
                        Image(systemName: "chevron.down").font(.system(size: 13, weight: .semibold)).foregroundStyle(theme.faint)
                    }
                    .font(.lantern(.body))
                    .settingsRow()
                }
                .buttonStyle(.plain)
            }
        }
        .sheetCard()
    }

    private func card(_ rows: [NewChatRow]) -> some View {
        VStack(spacing: 0) { lines(rows) }.sheetCard()
    }

    @ViewBuilder private func lines(_ rows: [NewChatRow]) -> some View {
        ForEach(rows, id: \.pick) { row in
            if row.pick != rows.first?.pick { hairline }
            Button { choose(row.pick) } label: {
                HStack(spacing: 12) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(row.title)
                            .font(.lantern(.body).weight(row.selected ? .semibold : .regular))
                            .foregroundStyle(theme.ink)
                        if let detail = row.detail {
                            Text(detail).font(.lantern(.footnote)).foregroundStyle(theme.muted)
                        }
                    }
                    .multilineTextAlignment(.leading)
                    Spacer(minLength: 8)
                    Image(systemName: "checkmark")
                        .font(.body.weight(.semibold))
                        .foregroundStyle(theme.accent)
                        .opacity(row.selected ? 1 : 0)
                        .accessibilityHidden(true)
                }
                .settingsRow()
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(row.selected ? .isSelected : [])
        }
    }

    private var hairline: some View {
        Rectangle().fill(theme.line).frame(height: 0.5).padding(.leading, 14)
    }
}
