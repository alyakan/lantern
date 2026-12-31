import LanternView
import SwiftUI

/// What runs, in a dark well: the command in mono with a "$" beside it, or other words as they are. Whole (`lines` nil), it
/// is selectable in part; cut short, touch and hold copies all of it. The "$" is drawn beside the words, never copied.
struct CommandWell: View {
    let text: String
    var command = false
    var lines: Int? = 6
    /// The whole card as plain text, offered beside Copy (nil: not a card's, as the terminal's).
    var card: String?
    @Environment(\.theme) private var theme

    var body: some View {
        if lines == nil {
            well {
                CardWords(text: text, mono: true, card: card, name: command ? "Command" : nil)
            }
        } else {
            well {
                Text(text)
                    .font(.lantern(.mono))
                    .foregroundStyle(theme.ink)
                    .lineLimit(lines)
                    .accessibilityLabel(command ? "Command: \(text)" : text)
            }
            .copies([(command ? "Copy Command" : "Copy", text), ("Copy Card", card ?? "")])
        }
    }

    private func well(@ViewBuilder words: () -> some View) -> some View {
        HStack(alignment: .top, spacing: 8) {
            if command {
                Text("$").font(.lantern(.mono)).foregroundStyle(theme.muted).accessibilityHidden(true)
            }
            words().frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .background(theme.codeBackground, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
    }
}

/// The change a file prompt would make, read from the prompt's own input, so what is allowed is what is seen: each edit's lines,
/// added and removed tinted, with what was left out said under them.
struct PreviewView: View {
    let preview: DiffPreview
    @Environment(\.theme) private var theme

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            ForEach(Array(preview.blocks.enumerated()), id: \.offset) { _, block in
                VStack(alignment: .leading, spacing: 4) {
                    if let title = block.title {
                        Text(title).font(.lantern(.caption).weight(.semibold)).foregroundStyle(theme.muted)
                    }
                    // As wide as the box, a long line wrapping under itself, as GitHub shows a change on a phone.
                    VStack(alignment: .leading, spacing: 0) {
                        let texts = dedent(block.lines.map(\.text))
                        ForEach(Array(block.lines.enumerated()), id: \.offset) { i, line in
                            PreviewLineView(sign: line.sign, text: texts[i])
                        }
                    }
                    .padding(.vertical, 6)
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
    let sign: PreviewLine.Sign
    let text: String
    @Environment(\.theme) private var theme

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 0) {
            Text(sign == .add ? "+" : sign == .del ? "−" : " ")
                .foregroundStyle(sign == .add ? theme.add : theme.del)
                .frame(width: 20)
            Text(text.isEmpty ? " " : text)
                .foregroundStyle(theme.ink)
                .textSelection(.enabled)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.trailing, 10)
        }
        .font(.system(size: 13, design: .monospaced))
        .padding(.vertical, 1.5)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(sign == .add ? theme.add.opacity(0.14) : sign == .del ? theme.del.opacity(0.14) : .clear)
    }
}

/// The field of a QuestionForm that has the keyboard.
struct TypedField: Equatable {
    /// Which question it is, and whether it is the last (Send is right under it).
    let index: Int
    let last: Bool
    /// From the top of the form to the field's foot, and the field's height.
    let foot: CGFloat
    let height: CGFloat
    /// Whether the cursor is at the end of what is in it.
    let atEnd: Bool
}

/// Picks for a question prompt, one question after another: each option a row, ticked when picked (one, or several when the
/// question allows), and a field for words of your own. `onSend` gets the answers once every question has one. A question with
/// one answer folds to its pick once made (held lit a moment first, the others dimmed), with Change to see them all again.
struct QuestionForm: View {
    let questions: [Question]
    var sending = false
    /// The options' fill: the sheet's card colour (it stands off a sheet that has gone solid), or what the dock gives.
    var fill: Color?
    /// Whether each question shows its short header over it (the dock puts a lone question's in its own top line).
    var headers = true
    /// The whole card as plain text, for Copy Card (nil: the questions themselves are the card).
    var card: String?
    /// Told which field is being typed in and where it is (nil: none is), for whoever scrolls the form to keep it in sight.
    var typing: ((TypedField?) -> Void)?
    let onSend: ([(String, String)]) -> Void
    @Environment(\.theme) private var theme
    @Environment(\.threadIds) private var threadIds
    @State private var picks: [String: [String]] = [:]
    @State private var typed: [String: String] = [:]
    @FocusState private var focused: String?
    @State private var cursors: [String: TextSelection] = [:]
    /// Each field's box, from the top of the form.
    @State private var boxes: [String: CGRect] = [:]
    private static let space = "QuestionForm"
    /// The one-answer questions folded to their pick.
    @State private var folded: Set<String> = []
    /// The one-answer questions whose pick is being held before they fold.
    @State private var holding: Set<String> = []

    /// How long a pick stays lit, the others dimmed, before its question folds.
    private static let holdMs = 450

    var body: some View {
        let answers = answersFrom(questions, picks: picks, typed: typed)
        let card = card ?? questions.map(questionText).joined(separator: "\n\n")
        VStack(alignment: .leading, spacing: 18) {
            ForEach(questions, id: \.question) { q in
                VStack(alignment: .leading, spacing: 8) {
                    if headers, !q.header.isEmpty {
                        Text(q.header.uppercased()).font(.lantern(.caption).weight(.bold)).tracking(0.6).foregroundStyle(theme.accentInk)
                    }
                    CardWords(text: withThreadTitles(q.question, threadIds), weight: .semibold, card: card)
                    let isFolded = folded.contains(q.question)
                    let chosen = picks[q.question, default: []]
                    ForEach(q.options.filter { !isFolded || chosen.contains($0.label) }, id: \.label) { option in
                        optionRow(q, option, folded: isFolded)
                            // A row is a button: touch and hold copies it, and picks nothing.
                            .copies([("Copy Option", option.description.isEmpty ? option.label : "\(option.label): \(option.description)"), ("Copy Card", card)])
                            .transition(.opacity)
                    }
                    if !isFolded {
                        TextField("Or say something else", text: Binding(get: { typed[q.question] ?? "" }, set: { typed[q.question] = $0 }), selection: Binding(get: { cursors[q.question] }, set: { cursors[q.question] = $0 }), axis: .vertical)
                            .focused($focused, equals: q.question)
                            .font(.lantern(.callout))
                            .lineLimit(1 ... 4)
                            .padding(.horizontal, 14)
                            .padding(.vertical, 10)
                            .background(fill ?? theme.sheetCard, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(fill == nil ? theme.line : .clear, lineWidth: 0.5))
                            .onGeometryChange(for: CGRect.self) { $0.frame(in: .named(Self.space)).integral } action: { boxes[q.question] = $0 }
                            .transition(.opacity)
                    }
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
            // A light tap only when the send starts.
            .sensoryFeedback(.selection, trigger: sending) { _, now in now }
        }
        .coordinateSpace(.named(Self.space))
        .keyboardAfterTurn($focused, down: nil)
        .onChange(of: typedField) { _, now in typing?(now) }
        .onDisappear { typing?(nil) }
    }

    private var typedField: TypedField? {
        guard let focused, let index = questions.firstIndex(where: { $0.question == focused }), let box = boxes[focused] else { return nil }
        return TypedField(index: index, last: index == questions.count - 1, foot: box.maxY, height: box.height, atEnd: cursors[focused].atEnd(of: typed[focused] ?? ""))
    }

    private func optionRow(_ q: Question, _ option: QuestionOption, folded isFolded: Bool) -> some View {
        let chosen = picks[q.question, default: []]
        let picked = chosen.contains(option.label)
        // A one-answer question just picked: the others dim while the pick is held, before the fold.
        let dimmed = holding.contains(q.question) && !picked
        return Button {
            if isFolded {
                withAnimation(.calm(.smooth(duration: 0.35))) { _ = folded.remove(q.question) }
                return
            }
            var now = chosen
            if q.multiSelect {
                if picked { now.removeAll { $0 == option.label } } else { now.append(option.label) }
            } else {
                now = picked ? [] : [option.label]
            }
            withAnimation(.calm(.smooth(duration: 0.2))) {
                picks[q.question] = now
                if !q.multiSelect, !now.isEmpty { holding.insert(q.question) } else { holding.remove(q.question) }
            }
            guard !q.multiSelect, !now.isEmpty else { return }
            Task {
                try? await Task.sleep(for: .milliseconds(Self.holdMs))
                guard picks[q.question] == now else { return }
                withAnimation(.calm(.smooth(duration: 0.35))) {
                    holding.remove(q.question)
                    folded.insert(q.question)
                    // Words typed would be sent in place of the pick: folded, the pick is the answer.
                    typed[q.question] = nil
                    // The cursor was a place in those words.
                    cursors[q.question] = nil
                }
            }
        } label: {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Image(systemName: picked ? (q.multiSelect ? "checkmark.square.fill" : "checkmark.circle.fill") : (q.multiSelect ? "square" : "circle"))
                    .foregroundStyle(picked ? theme.accent : theme.faint)
                VStack(alignment: .leading, spacing: 2) {
                    Text(withThreadTitles(option.label, threadIds)).font(.lantern(.callout).weight(.semibold)).foregroundStyle(theme.ink)
                    if !option.description.isEmpty {
                        Text(withThreadTitles(option.description, threadIds)).font(.lantern(.footnote)).foregroundStyle(theme.muted)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .layoutPriority(1)
                if isFolded {
                    Text("Change")
                        .font(.lantern(.footnote).weight(.semibold))
                        .foregroundStyle(theme.accentInk)
                        .fixedSize()
                        .transition(.opacity)
                }
            }
            .padding(12)
            .background(picked ? theme.accentSoft : fill ?? theme.sheetCard, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(picked ? theme.accent : fill == nil ? theme.line : .clear, lineWidth: picked ? 1.5 : 0.5))
            .opacity(dimmed ? 0.45 : 1)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .sensoryFeedback(.selection, trigger: picked)
        .accessibilityAddTraits(picked ? .isSelected : [])
        .accessibilityHint(isFolded ? "Shows the other choices again" : "")
    }
}
