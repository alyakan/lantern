import LanternView
import SwiftUI

/// What runs, in a dark well: the command in mono with a "$" before it, or other words as they are. Selectable, so it can be copied.
struct CommandWell: View {
    let text: String
    var command = false
    var lines: Int? = 6
    @Environment(\.theme) private var theme

    var body: some View {
        Text(command ? "$ \(text)" : text)
            .font(.lantern(.mono))
            .foregroundStyle(theme.ink)
            .lineLimit(lines)
            .textSelection(.enabled)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
            .background(theme.codeBackground, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .accessibilityLabel(command ? "Command: \(text)" : text)
    }
}

/// The change a file prompt would make, read from the prompt's own input, so what is allowed is what is seen: each edit's lines,
/// added and removed tinted, with what was left out said under them.
struct PreviewView: View {
    let preview: DiffPreview
    @Environment(\.theme) private var theme
    @State private var width: CGFloat = 0

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            ForEach(Array(preview.blocks.enumerated()), id: \.offset) { _, block in
                VStack(alignment: .leading, spacing: 4) {
                    if let title = block.title {
                        Text(title).font(.lantern(.caption).weight(.semibold)).foregroundStyle(theme.muted)
                    }
                    ScrollView(.horizontal, showsIndicators: false) {
                        // Each line as wide as the widest, and never narrower than the box, so the tints run edge to edge.
                        // A one-column grid: the column is as wide as its widest line, and each line fills it.
                        Grid(alignment: .leading, horizontalSpacing: 0, verticalSpacing: 0) {
                            ForEach(Array(block.lines.enumerated()), id: \.offset) { _, line in
                                GridRow { PreviewLineView(line: line, minWidth: width) }
                            }
                        }
                        .padding(.vertical, 6)
                    }
                    .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
                    .background(theme.codeBackground)
                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                }
            }
            if let note {
                Text(note).font(.lantern(.footnote)).foregroundStyle(theme.muted)
            }
        }
    }

    private var note: String? {
        let parts = [
            preview.replaceAll ? "This changes every place the text appears; one is shown." : nil,
            preview.hidden > 0 ? "\(preview.hidden) more line\(preview.hidden == 1 ? "" : "s") not shown." : nil,
            preview.partial ? "Only part of the change came through: the rest is on your Mac." : nil,
        ].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: " ")
    }
}

private struct PreviewLineView: View {
    let line: PreviewLine
    var minWidth: CGFloat = 0
    @Environment(\.theme) private var theme

    var body: some View {
        HStack(spacing: 0) {
            Text(line.sign == .add ? "+" : line.sign == .del ? "−" : " ")
                .foregroundStyle(line.sign == .add ? theme.add : theme.del)
                .frame(width: 22)
            Text(line.text.isEmpty ? " " : line.text)
                .foregroundStyle(theme.ink)
                .fixedSize()
                .padding(.trailing, 12)
        }
        .font(.lantern(.mono))
        .padding(.vertical, 1)
        .frame(minWidth: minWidth, maxWidth: .infinity, alignment: .leading)
        .background(line.sign == .add ? theme.add.opacity(0.14) : line.sign == .del ? theme.del.opacity(0.14) : .clear)
    }
}

/// Picks for a question prompt, one question after another: each option a row, ticked when picked (one, or several when the
/// question allows), and a field for words of your own. `onSend` gets the answers once every question has one.
struct QuestionForm: View {
    let questions: [Question]
    var sending = false
    /// The options' fill: the sheet's card colour (it stands off a sheet that has gone solid), or what the dock gives.
    var fill: Color?
    let onSend: ([(String, String)]) -> Void
    @Environment(\.theme) private var theme
    @State private var picks: [String: [String]] = [:]
    @State private var typed: [String: String] = [:]

    var body: some View {
        let answers = answersFrom(questions, picks: picks, typed: typed)
        VStack(alignment: .leading, spacing: 18) {
            ForEach(questions, id: \.question) { q in
                VStack(alignment: .leading, spacing: 8) {
                    if !q.header.isEmpty {
                        Text(q.header.uppercased()).font(.lantern(.caption).weight(.bold)).tracking(0.6).foregroundStyle(theme.accentInk)
                    }
                    Text(q.question).font(.lantern(.body).weight(.semibold)).foregroundStyle(theme.ink)
                    ForEach(q.options, id: \.label) { option in
                        optionRow(q, option)
                    }
                    TextField("Or say something else", text: Binding(get: { typed[q.question] ?? "" }, set: { typed[q.question] = $0 }), axis: .vertical)
                        .font(.lantern(.callout))
                        .lineLimit(1 ... 4)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 10)
                        .background(fill ?? theme.sheetCard, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(fill == nil ? theme.line : .clear, lineWidth: 0.5))
                }
            }
            Button {
                if let answers { onSend(answers) }
            } label: {
                Text(sending ? "Sending…" : "Send")
                    .font(.lantern(.callout).weight(.semibold))
                    .foregroundStyle(theme.onAccent)
                    .frame(maxWidth: .infinity, minHeight: 48)
                    .background(theme.accent.opacity(answers == nil ? 0.4 : 1), in: Capsule())
            }
            .buttonStyle(.plain)
            .disabled(answers == nil || sending)
        }
    }

    private func optionRow(_ q: Question, _ option: QuestionOption) -> some View {
        let picked = picks[q.question, default: []].contains(option.label)
        return Button {
            var now = picks[q.question, default: []]
            if q.multiSelect {
                if picked { now.removeAll { $0 == option.label } } else { now.append(option.label) }
            } else {
                now = picked ? [] : [option.label]
            }
            withAnimation(.smooth(duration: 0.2)) { picks[q.question] = now }
        } label: {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Image(systemName: picked ? (q.multiSelect ? "checkmark.square.fill" : "checkmark.circle.fill") : (q.multiSelect ? "square" : "circle"))
                    .foregroundStyle(picked ? theme.accent : theme.faint)
                VStack(alignment: .leading, spacing: 2) {
                    Text(option.label).font(.lantern(.callout).weight(.semibold)).foregroundStyle(theme.ink)
                    if !option.description.isEmpty {
                        Text(option.description).font(.lantern(.footnote)).foregroundStyle(theme.muted)
                    }
                }
                Spacer(minLength: 0)
            }
            .padding(12)
            .background(picked ? theme.accentSoft : fill ?? theme.sheetCard, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(picked ? theme.accent : fill == nil ? theme.line : .clear, lineWidth: picked ? 1.5 : 0.5))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .sensoryFeedback(.selection, trigger: picked)
        .accessibilityAddTraits(picked ? .isSelected : [])
    }
}
