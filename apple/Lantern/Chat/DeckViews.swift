import LanternSync
import LanternView
import SwiftUI

/// The marks a person has given a deck on this phone and not sent yet, with how to build and their note, kept while the app
/// runs (closing the deck or leaving the chat keeps them), by the deck message's id.
@MainActor @Observable
final class DeckDrafts {
    static let shared = DeckDrafts()

    struct Draft: Equatable {
        var marks: Marks = [:]
        var pace: BuildPace = .through
        var note = ""
    }

    private var drafts: [String: Draft] = [:]

    func draft(_ id: String, carried: Marks) -> Draft {
        drafts[id] ?? Draft(marks: carried)
    }

    func set(_ id: String, carried: Marks, _ change: (inout Draft) -> Void) {
        var d = draft(id, carried: carried)
        change(&d)
        drafts[id] = d
    }
}

extension DeckState {
    /// The marks shown: those it was sent with, or the draft.
    @MainActor func marks(_ id: String) -> Marks {
        sent ?? DeckDrafts.shared.draft(id, carried: carried).marks
    }
}

/// A mark's colour, in the strip and on the progress bar.
extension MarkTone {
    func color(_ theme: Theme) -> Color {
        switch self {
        case .got: theme.done
        case .change: theme.accent
        case .reject, .wrong: theme.del
        }
    }
}

/// The deck's progress: a segment per card, coloured by its mark, the current one ringed.
struct DeckSegments: View {
    let deck: Deck
    let marks: Marks
    var at: Int?
    var go: ((Int) -> Void)?
    @Environment(\.theme) private var theme

    var body: some View {
        SegmentRow {
            ForEach(Array(deck.cards.enumerated()), id: \.element.key) { i, card in
                Capsule()
                    .fill(markTone(marks[card.key], card)?.color(theme) ?? theme.line)
                    .frame(height: 4)
                    .overlay(Capsule().strokeBorder(i == at ? theme.ink.opacity(0.6) : .clear, lineWidth: 1).padding(-2))
                    .contentShape(Rectangle().inset(by: -8))
                    .onTapGesture { go?(i) }
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(tally(deck, marks).marked) of \(deck.cards.count) cards marked")
    }
}

/// Equal segments across the width it has, 4 points apart, the gaps closing up when there are too many to keep them: a long
/// deck’s gaps alone were wider than a small screen.
private struct SegmentRow: Layout {
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let asked = proposal.width.flatMap { $0.isFinite ? $0 : nil }
        return CGSize(width: asked ?? CGFloat(subviews.count) * 8, height: subviews.map { $0.sizeThatFits(.unspecified).height }.max() ?? 0)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        guard !subviews.isEmpty else { return }
        let count = CGFloat(subviews.count)
        let gap = min(4, bounds.width / (2 * count))
        let each = max(0, (bounds.width - gap * (count - 1)) / count)
        for (i, view) in subviews.enumerated() {
            view.place(at: CGPoint(x: bounds.minX + CGFloat(i) * (each + gap), y: bounds.minY), proposal: ProposedViewSize(width: each, height: bounds.height))
        }
    }
}

/// A deck in the chat: its name and title, how far the marks have come, and the way into it.
struct DeckCardRow: View {
    let row: DeckRow
    let open: () -> Void
    @Environment(\.theme) private var theme

    var body: some View {
        let deck = row.state.deck
        let marks = row.state.marks(row.id)
        let t = tally(deck, marks)
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 6) {
                Image(systemName: "rectangle.stack")
                    .font(.system(size: 11, weight: .bold))
                Text("\(deck.name) deck".uppercased())
                    .tracking(0.6)
            }
            .font(.lantern(.caption).weight(.bold))
            .foregroundStyle(row.state.live ? theme.accentInk : theme.muted)
            Text(deck.title)
                .font(.lantern(.heading))
                .foregroundStyle(theme.ink)
            if !deck.lead.isEmpty {
                Text(deck.lead)
                    .font(.lantern(.callout))
                    .foregroundStyle(theme.ink2)
                    .lineLimit(3)
            }
            if !deck.cards.isEmpty {
                DeckSegments(deck: deck, marks: marks)
                    .padding(.vertical, 2)
            }
            HStack(spacing: 10) {
                Text(status(deck, t))
                    .font(.lantern(.footnote))
                    .foregroundStyle(theme.muted)
                    .lineLimit(2)
                Spacer(minLength: 4)
                Button(action: open) {
                    Text(row.state.live ? (t.marked == 0 ? "Open the deck" : "Go on") : "See the deck")
                        .font(.lantern(.callout).weight(.semibold))
                        .foregroundStyle(row.state.live ? theme.onAccent : theme.ink)
                        .padding(.horizontal, 16)
                        .padding(.vertical, 9)
                        .background(row.state.live ? theme.accent : theme.raised, in: Capsule())
                }
                .buttonStyle(.plain)
                .disabled(deck.cards.isEmpty)
            }
        }
        .padding(16)
        .background(theme.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(row.state.live ? theme.accent.opacity(0.5) : theme.line, lineWidth: 1))
        .contentShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        .onTapGesture { if !deck.cards.isEmpty { open() } }
        .accessibilityAction(named: "Open the deck", open)
    }

    private func status(_ deck: Deck, _ t: Tally) -> String {
        if row.item.streaming { return deck.cards.isEmpty ? "Dealing the cards…" : "Dealing… \(deck.cards.count) so far" }
        let cards = deck.cards.count == 1 ? "1 card" : "\(deck.cards.count) cards"
        if row.state.sent != nil {
            let parts = [t.got + t.agree > 0 ? "\(t.got + t.agree) \(t.agree > 0 ? "agreed" : "got it")" : nil, t.change > 0 ? "\(t.change) to change" : nil, t.reject > 0 ? "\(t.reject) rejected" : nil].compactMap { $0 }
            return "Sent · " + (parts.isEmpty ? cards : parts.joined(separator: ", "))
        }
        if !row.state.live { return cards }
        return t.marked == 0 ? cards : "\(t.marked) of \(deck.cards.count) marked"
    }
}

/// The quick changes a card's Change offers before you write your own (the Mac's QUICK_CHANGES).
private let quickChanges = ["Split it in two", "Do it first", "Leave it out", "Make it simpler"]

/// A deck, full screen: a card at a time (swipe between them), its back a flip away, and at the end the recap that sends
/// every mark in one message. `row` is read again as the chat moves on, so an answer to a question lands on its card.
struct DeckScreen: View {
    let id: String
    let row: () -> DeckRow?
    let send: (String) -> Void
    /// Closes the panel it stands in (an iPad's deck panel) instead of dismissing a sheet.
    var close: (() -> Void)? = nil
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss
    @State private var at = 0
    @State private var flipped: String?
    @State private var changing: DeckCard?
    @State private var started = false
    private var drafts: DeckDrafts { .shared }

    var body: some View {
        NavigationStack {
            if let row = row() {
                content(row)
            } else {
                ContentUnavailableView("This deck is gone", systemImage: "rectangle.stack")
            }
        }
    }

    private func content(_ row: DeckRow) -> some View {
        let deck = row.state.deck
        let marks = row.state.marks(id)
        let canMark = row.state.live && !row.item.streaming
        return Group {
            if close != nil {
                panelBody(row, deck: deck, marks: marks, canMark: canMark)
            } else {
                sheetBody(row, deck: deck, marks: marks, canMark: canMark)
            }
        }
        .background(theme.ground)
        .safeAreaInset(edge: .bottom) { if close == nil { bar(row, deck: deck, marks: marks, canMark: canMark) } }
        .navigationTitle("\(deck.name) deck")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button("Close") { if let close { close() } else { dismiss() } }
            }
            ToolbarItem(placement: .primaryAction) {
                Text(row.state.sent != nil ? "Sent" : "\(tally(deck, marks).marked) of \(deck.cards.count)")
                    .font(.lantern(.footnote).monospacedDigit())
                    .foregroundStyle(theme.muted)
            }
        }
        .sheet(item: $changing) { card in
            ChangeSheet(card: card, note: { if case let .change(n) = marks[card.key] { n } else { "" } }()) { note in
                mark(row, card, .change(note), advance: true)
            }
            .themed()
            .presentationDetents([.medium, .large])
        }
        .onChange(of: at) { flipped = nil }
        .onAppear {
            // A rewritten deck opens on its first changed card; any other on its first card without a mark, or its end when all have one.
            guard !started else { return }
            started = true
            at = deck.cards.firstIndex(where: \.changed) ?? deck.cards.firstIndex { marks[$0.key] == nil } ?? deck.cards.count
        }
    }

    /// The sheet (iPhone): a card at a time in a pager, the buttons in a bar under it.
    private func sheetBody(_ row: DeckRow, deck: Deck, marks: Marks, canMark: Bool) -> some View {
        VStack(spacing: 12) {
            DeckSegments(deck: deck, marks: marks, at: at) { i in withAnimation(.calm(.smooth(duration: 0.3))) { at = i } }
                .padding(.horizontal, 20)
                .padding(.top, 4)
            TabView(selection: $at) {
                ForEach(Array(deck.cards.enumerated()), id: \.element.key) { i, card in
                    ScrollView {
                        CardFace(deck: deck, card: card, mark: marks[card.key], canMark: canMark, back: flipped == card.key, asks: row.state.asks[card.key] ?? [],
                                 flip: { withAnimation(.calm(.smooth(duration: 0.3))) { flipped = flipped == card.key ? nil : card.key } },
                                 pick: { letter in mark(row, card, .pick(letter), advance: false) },
                                 ask: canMark ? { q in send(askText(card, q)) } : nil)
                            .padding(.horizontal, 20)
                            .padding(.bottom, 24)
                    }
                    .tag(i)
                }
                ScrollView {
                    Recap(deck: deck, marks: marks, sent: row.state.sent != nil, canMark: canMark, draft: drafts.draft(id, carried: row.state.carried),
                          pace: { p in drafts.set(id, carried: row.state.carried) { $0.pace = p } },
                          note: { n in drafts.set(id, carried: row.state.carried) { $0.note = n } },
                          go: { i in withAnimation(.calm(.smooth(duration: 0.3))) { at = i } })
                        .padding(.horizontal, 20)
                        .padding(.bottom, 24)
                }
                .tag(deck.cards.count)
            }
            .tabViewStyle(.page(indexDisplayMode: .never))
        }
    }

    /// The iPad's side panel: one scroll with the progress on top, the card as tall as its words, its buttons under it,
    /// and the other cards listed below.
    private func panelBody(_ row: DeckRow, deck: Deck, marks: Marks, canMark: Bool) -> some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(spacing: 14) {
                    DeckSegments(deck: deck, marks: marks, at: at) { i in withAnimation(.calm(.smooth(duration: 0.3))) { at = i } }
                        .padding(.top, 4)
                        .id("top")
                    if at < deck.cards.count {
                        let card = deck.cards[at]
                        CardFace(deck: deck, card: card, mark: marks[card.key], canMark: canMark, back: flipped == card.key, asks: row.state.asks[card.key] ?? [],
                                 minHeight: 0,
                                 flip: { withAnimation(.calm(.smooth(duration: 0.3))) { flipped = flipped == card.key ? nil : card.key } },
                                 pick: { letter in mark(row, card, .pick(letter), advance: false) },
                                 ask: canMark ? { q in send(askText(card, q)) } : nil)
                    } else {
                        Recap(deck: deck, marks: marks, sent: row.state.sent != nil, canMark: canMark, draft: drafts.draft(id, carried: row.state.carried),
                              pace: { p in drafts.set(id, carried: row.state.carried) { $0.pace = p } },
                              note: { n in drafts.set(id, carried: row.state.carried) { $0.note = n } },
                              go: { i in withAnimation(.calm(.smooth(duration: 0.3))) { at = i } })
                    }
                    bar(row, deck: deck, marks: marks, canMark: canMark, padded: false)
                    let others = otherCardsOf(deck, at: at)
                    if !others.isEmpty {
                        VStack(alignment: .leading, spacing: 8) {
                            Text("The other cards")
                                .font(.lantern(.caption).weight(.semibold))
                                .foregroundStyle(theme.muted)
                                .padding(.top, 6)
                            ForEach(others, id: \.self) { i in otherCardRow(deck.cards[i], i, marks: marks) }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.bottom, 24)
            }
            .onChange(of: at) { withAnimation(.calm(.smooth(duration: 0.3))) { proxy.scrollTo("top", anchor: .top) } }
        }
    }

    private func otherCardRow(_ card: DeckCard, _ i: Int, marks: Marks) -> some View {
        Button { withAnimation(.calm(.smooth(duration: 0.3))) { at = i } } label: {
            HStack(spacing: 10) {
                Circle()
                    .fill(markTone(marks[card.key], card)?.color(theme) ?? theme.line)
                    .frame(width: 8, height: 8)
                Text("\(card.kind == .check ? "Quick check \(card.n)" : "\(card.n)") · \(card.title)")
                    .font(.lantern(.callout))
                    .foregroundStyle(theme.ink)
                    .lineLimit(1)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(theme.surface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        }
        .buttonStyle(.plain)
    }

    /// The buttons under the card: its marks, or at the end of the deck, sending it.
    @ViewBuilder
    private func bar(_ row: DeckRow, deck: Deck, marks: Marks, canMark: Bool, padded: Bool = true) -> some View {
        let card = at < deck.cards.count ? deck.cards[at] : nil
        HStack(spacing: 10) {
            if !canMark {
                Text(row.state.sent != nil ? "Sent back to \(agentWord)" : row.item.streaming ? "Dealing the cards…" : "This deck is closed")
                    .font(.lantern(.footnote))
                    .foregroundStyle(theme.muted)
                    .frame(maxWidth: .infinity)
            } else if let card {
                if card.kind == .check {
                    button(marks[card.key] == nil ? "Pick an answer" : "Next card", primary: marks[card.key] != nil) { next(deck) }
                } else if card.isFinding {
                    button("Reject", primary: false, chosen: marks[card.key] == .reject) { mark(row, card, .reject, advance: true) }
                    button("Agree", primary: true) { mark(row, card, .agree, advance: true) }
                } else {
                    button("Change…", primary: false, chosen: { if case .change = marks[card.key] { true } else { false } }()) { changing = card }
                    button("Got it", primary: true) { mark(row, card, .got, advance: true) }
                }
            } else {
                let changes = changesOf(deck, marks).count
                let label = changes > 0 ? "Send \(changes) change\(changes == 1 ? "" : "s")" : deck.isPlan ? "Lock the plan and build" : "Send the deck"
                button(label, primary: true) {
                    let d = drafts.draft(id, carried: row.state.carried)
                    send(deckAnswers(deck, marks, pace: d.pace, note: d.note))
                    if let close { close() } else { dismiss() }
                }
                .disabled(!allMarked(deck, marks) || deck.cards.isEmpty)
                .opacity(allMarked(deck, marks) ? 1 : 0.5)
            }
        }
        .padding(.horizontal, padded ? 20 : 0)
        .padding(.top, padded ? 10 : 0)
        .padding(.bottom, padded ? 6 : 0)
        .background(theme.ground)
    }

    private var agentWord: String { "Claude" }

    private func button(_ title: String, primary: Bool, chosen: Bool = false, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .font(.lantern(.callout).weight(.semibold))
                .foregroundStyle(primary ? theme.onAccent : theme.ink)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 13)
                .background(primary ? theme.accent : chosen ? theme.accentSoft : theme.raised, in: Capsule())
        }
        .buttonStyle(.plain)
    }

    private func next(_ deck: Deck) {
        withAnimation(.calm(.smooth(duration: 0.3))) { at = min(at + 1, deck.cards.count) }
    }

    /// Puts a mark on a card and, for a mark that ends with the card, moves on to the next card without one (or the end).
    private func mark(_ row: DeckRow, _ card: DeckCard, _ mark: Mark, advance: Bool) {
        drafts.set(id, carried: row.state.carried) { $0.marks[card.key] = mark }
        guard advance else { return }
        let deck = row.state.deck
        let marks = row.state.marks(id)
        let ahead = deck.cards.indices.first { $0 > at && marks[deck.cards[$0].key] == nil }
        let anywhere = deck.cards.indices.first { marks[deck.cards[$0].key] == nil }
        withAnimation(.calm(.smooth(duration: 0.3))) { at = ahead ?? anywhere ?? deck.cards.count }
    }
}

/// One card, front or back.
private struct CardFace: View {
    let deck: Deck
    let card: DeckCard
    let mark: Mark?
    let canMark: Bool
    let back: Bool
    let asks: [CardAsk]
    var minHeight: CGFloat = 320
    let flip: () -> Void
    let pick: (String) -> Void
    let ask: ((String) -> Void)?
    @Environment(\.theme) private var theme
    @State private var question = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 8) {
                Text(back ? "Why this way" : card.kind == .check ? "Quick check \(card.n)" : "Card \(card.n) of \(deck.cards.filter { $0.kind == .card }.count)")
                    .font(.lantern(.caption).weight(.semibold))
                    .foregroundStyle(theme.muted)
                if let severity = card.severity {
                    tag(severity.rawValue.capitalized, ink: severity == .blocker ? theme.del : severity == .shouldFix ? theme.notice : theme.ink2)
                }
                if card.changed { tag("Changed", ink: theme.accentInk, fill: theme.accentSoft) }
                Spacer(minLength: 4)
                if card.kind == .card, !card.back.isEmpty || !asks.isEmpty || ask != nil {
                    Button(action: flip) {
                        Label(back ? "Front" : "Why", systemImage: "arrow.triangle.2.circlepath")
                            .font(.lantern(.footnote).weight(.semibold))
                            .foregroundStyle(theme.ink2)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 5)
                            .background(theme.raised, in: Capsule())
                    }
                    .buttonStyle(.plain)
                }
            }
            Text(card.title)
                .font(back ? .lantern(.body).weight(.semibold) : .lantern(.heading))
                .foregroundStyle(back ? theme.ink2 : theme.ink)
            if back { backSide } else { frontSide }
        }
        .padding(20)
        .frame(maxWidth: .infinity, minHeight: minHeight, alignment: .topLeading)
        .background(back ? theme.surface : theme.sheetCard, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).strokeBorder(theme.line, lineWidth: 1))
        .shadow(color: .black.opacity(0.06), radius: 10, y: 3)
        .padding(.top, 6)
    }

    @ViewBuilder private var frontSide: some View {
        if !card.gist.isEmpty {
            MarkdownView(text: card.gist)
        }
        if !card.front.isEmpty {
            MarkdownView(text: card.front, font: .lantern(.callout))
        }
        if card.kind == .check { answers }
        if !card.files.isEmpty {
            VStack(alignment: .leading, spacing: 4) {
                ForEach(card.files, id: \.self) { f in
                    Text(f).font(.lantern(.mono)).foregroundStyle(theme.ink2).lineLimit(1).truncationMode(.middle)
                }
            }
        }
        if case let .change(note) = mark {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text("Your change").font(.lantern(.caption).weight(.bold)).foregroundStyle(theme.accentInk)
                Text(note).font(.lantern(.callout)).foregroundStyle(theme.ink)
            }
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(theme.accentSoft, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        }
    }

    @ViewBuilder private var backSide: some View {
        if card.back.isEmpty {
            Text("No back on this card. Ask about it below.")
                .font(.lantern(.callout))
                .foregroundStyle(theme.muted)
        } else {
            MarkdownView(text: card.back)
        }
        if !asks.isEmpty {
            VStack(alignment: .leading, spacing: 12) {
                Text("You asked").font(.lantern(.caption).weight(.semibold)).foregroundStyle(theme.muted)
                ForEach(asks) { a in
                    VStack(alignment: .trailing, spacing: 8) {
                        Text(a.question)
                            .font(.lantern(.callout))
                            .padding(.horizontal, 12)
                            .padding(.vertical, 8)
                            .background(theme.raised, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                            .frame(maxWidth: .infinity, alignment: .trailing)
                        if a.answer.isEmpty {
                            ProgressView().controlSize(.small).frame(maxWidth: .infinity, alignment: .leading)
                        } else {
                            MarkdownView(text: a.streaming ? a.answer + " ▍" : a.answer, font: .lantern(.callout))
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                    }
                }
            }
            .padding(.top, 6)
        }
        if let ask {
            HStack(spacing: 8) {
                TextField("Ask about this card", text: $question, axis: .vertical)
                    .font(.lantern(.callout))
                    .lineLimit(1 ... 4)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 10)
                    .background(theme.ground, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(theme.line, lineWidth: 1))
                Button {
                    ask(question)
                    question = ""
                } label: {
                    Image(systemName: "arrow.up")
                        .font(.system(size: 15, weight: .bold))
                        .foregroundStyle(theme.onAccent)
                        .frame(width: 36, height: 36)
                        .background(theme.accent, in: Circle())
                }
                .buttonStyle(.plain)
                .disabled(question.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                .accessibilityLabel("Ask")
            }
            .padding(.top, 4)
        }
    }

    /// A check's answers: pick one, then see whether it was right and why.
    @ViewBuilder private var answers: some View {
        let picked: String? = if case let .pick(l) = mark { l } else { nil }
        let right = card.answers.first { $0.right }?.letter
        VStack(spacing: 8) {
            ForEach(card.answers, id: \.letter) { a in
                let state: MarkTone? = picked == nil ? nil : a.letter == right ? .got : a.letter == picked ? .wrong : nil
                Button { if canMark { pick(a.letter) } } label: {
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        Text(a.letter)
                            .font(.lantern(.caption).weight(.bold))
                            .foregroundStyle(state == nil ? theme.ink2 : .white)
                            .frame(width: 22, height: 22)
                            .background(state?.color(theme) ?? theme.raised, in: Circle())
                        Text(a.text).font(.lantern(.callout)).foregroundStyle(theme.ink).multilineTextAlignment(.leading)
                        Spacer(minLength: 0)
                    }
                    .padding(12)
                    .background(state == .got ? theme.done.opacity(0.12) : state == .wrong ? theme.del.opacity(0.1) : theme.ground, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(state?.color(theme) ?? theme.line, lineWidth: 1))
                }
                .buttonStyle(.plain)
                .disabled(!canMark && picked != a.letter)
            }
        }
        if let picked {
            VStack(alignment: .leading, spacing: 6) {
                Text(picked == right ? "Right." : "Not quite: it's \(right ?? "another").")
                    .font(.lantern(.callout).weight(.semibold))
                    .foregroundStyle(picked == right ? theme.done : theme.del)
                if !card.back.isEmpty { MarkdownView(text: card.back, font: .lantern(.callout)) }
            }
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(theme.surface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        }
    }

    private func tag(_ text: String, ink: Color, fill: Color? = nil) -> some View {
        Text(text)
            .font(.lantern(.caption).weight(.semibold))
            .foregroundStyle(ink)
            .padding(.horizontal, 7)
            .padding(.vertical, 2)
            .background(fill ?? theme.raised, in: Capsule())
    }
}

/// The end of the deck: the marks added up, what goes back to Claude, how to build, and a note.
private struct Recap: View {
    let deck: Deck
    let marks: Marks
    let sent: Bool
    let canMark: Bool
    let draft: DeckDrafts.Draft
    let pace: (BuildPace) -> Void
    let note: (String) -> Void
    let go: (Int) -> Void
    @Environment(\.theme) private var theme

    var body: some View {
        let t = tally(deck, marks)
        let left = t.total - t.marked
        let goes = deck.cards.filter { [.change, .reject, .wrong].contains(markTone(marks[$0.key], $0)) }
        VStack(alignment: .leading, spacing: 16) {
            Text(sent ? "Sent" : "The end of the deck")
                .font(.lantern(.caption).weight(.semibold))
                .foregroundStyle(theme.muted)
            Text(left > 0 && !sent ? "\(left) card\(left == 1 ? "" : "s") still to mark" : summary(t))
                .font(.lantern(.heading))
                .foregroundStyle(theme.ink)
            if left > 0, !sent, let first = deck.cards.firstIndex(where: { marks[$0.key] == nil }) {
                Button("Go to the first one") { go(first) }
                    .font(.lantern(.callout).weight(.semibold))
                    .foregroundStyle(theme.accentInk)
            }
            if !goes.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    Text(sent ? "Went back to Claude" : "Goes back to Claude")
                        .font(.lantern(.caption).weight(.semibold))
                        .foregroundStyle(theme.muted)
                    ForEach(goes) { card in
                        Button { go(deck.cards.firstIndex(of: card) ?? 0) } label: {
                            VStack(alignment: .leading, spacing: 3) {
                                Text(card.title).font(.lantern(.callout).weight(.semibold)).foregroundStyle(theme.ink)
                                Text(line(card)).font(.lantern(.footnote)).foregroundStyle(theme.ink2)
                            }
                            .padding(12)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(theme.sheetCard, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(theme.line, lineWidth: 1))
                        }
                        .buttonStyle(.plain)
                    }
                    if !changesOf(deck, marks).isEmpty, !sent {
                        Text("Claude rewrites the cards you changed and deals the deck again.")
                            .font(.lantern(.footnote))
                            .foregroundStyle(theme.muted)
                    }
                }
            }
            if deck.isPlan, changesOf(deck, marks).isEmpty, canMark {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Once it's locked, build")
                        .font(.lantern(.caption).weight(.semibold))
                        .foregroundStyle(theme.muted)
                    choice(.through, "Straight through", "Then a Built deck, a card a step")
                    choice(.each, "A card after each step", "Stops for your mark after every step")
                }
            }
            if canMark {
                TextField("Anything else for Claude with this deck? (optional)", text: Binding(get: { draft.note }, set: { note($0) }), axis: .vertical)
                    .font(.lantern(.callout))
                    .lineLimit(2 ... 6)
                    .padding(12)
                    .background(theme.sheetCard, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(theme.line, lineWidth: 1))
            }
        }
        .padding(.top, 8)
    }

    private func summary(_ t: Tally) -> String {
        let parts = [t.got > 0 ? "\(t.got) got it" : nil, t.agree > 0 ? "\(t.agree) agreed" : nil, t.change > 0 ? "\(t.change) to change" : nil, t.reject > 0 ? "\(t.reject) rejected" : nil, t.right + t.wrong > 0 ? "\(t.right) of \(t.right + t.wrong) checks right" : nil].compactMap { $0 }
        return parts.isEmpty ? "Nothing marked" : parts.joined(separator: ", ")
    }

    private func line(_ card: DeckCard) -> String {
        switch marks[card.key] {
        case let .change(n): n
        case .reject: "Rejected: dropped for good"
        default: "A wrong pick: Claude clears it up"
        }
    }

    private func choice(_ value: BuildPace, _ label: String, _ hint: String) -> some View {
        Button { pace(value) } label: {
            HStack(spacing: 12) {
                Image(systemName: draft.pace == value ? "largecircle.fill.circle" : "circle")
                    .foregroundStyle(draft.pace == value ? theme.accentInk : theme.faint)
                VStack(alignment: .leading, spacing: 2) {
                    Text(label).font(.lantern(.callout).weight(.semibold)).foregroundStyle(theme.ink)
                    Text(hint).font(.lantern(.footnote)).foregroundStyle(theme.muted)
                }
                Spacer(minLength: 0)
            }
            .padding(12)
            .background(draft.pace == value ? theme.accentSoft : theme.sheetCard, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(draft.pace == value ? theme.accentInk.opacity(0.5) : theme.line, lineWidth: 1))
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(draft.pace == value ? .isSelected : [])
    }
}

/// What should change on a card: a quick pick, or your own words. Kept on the card and sent with the deck.
private struct ChangeSheet: View {
    let card: DeckCard
    @State var note: String
    let keep: (String) -> Void
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss
    @FocusState private var focused: Bool

    init(card: DeckCard, note: String, keep: @escaping (String) -> Void) {
        self.card = card
        _note = State(initialValue: note)
        self.keep = keep
    }

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 14) {
                Text(card.title)
                    .font(.lantern(.body).weight(.semibold))
                    .foregroundStyle(theme.ink)
                FlowRow(items: quickChanges) { pick in
                    Button { note = pick } label: {
                        Text(pick)
                            .font(.lantern(.footnote).weight(.semibold))
                            .foregroundStyle(note == pick ? theme.ink : theme.ink2)
                            .padding(.horizontal, 12)
                            .padding(.vertical, 7)
                            .background(note == pick ? theme.accentSoft : theme.raised, in: Capsule())
                    }
                    .buttonStyle(.plain)
                }
                TextField("Or say what should change", text: $note, axis: .vertical)
                    .font(.lantern(.body))
                    .lineLimit(3 ... 8)
                    .focused($focused)
                    .padding(12)
                    .background(theme.sheetCard, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(theme.line, lineWidth: 1))
                Text("Kept on the card, sent with the deck.")
                    .font(.lantern(.footnote))
                    .foregroundStyle(theme.muted)
                Spacer(minLength: 0)
            }
            .padding(20)
            .background(theme.ground)
            .navigationTitle("Change this card")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Keep") {
                        keep(note.trimmingCharacters(in: .whitespacesAndNewlines))
                        dismiss()
                    }
                    .disabled(note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
        }
    }
}

/// Chips that wrap onto as many lines as they need.
private struct FlowRow<Content: View>: View {
    let items: [String]
    let content: (String) -> Content

    var body: some View {
        Flow(spacing: 8) {
            ForEach(items, id: \.self) { content($0) }
        }
    }
}

private struct Flow: Layout {
    var spacing: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache _: inout ()) -> CGSize {
        let rows = arrange(proposal.width ?? .infinity, subviews)
        return CGSize(width: proposal.width ?? rows.width, height: rows.height)
    }

    func placeSubviews(in bounds: CGRect, proposal _: ProposedViewSize, subviews: Subviews, cache _: inout ()) {
        var x = bounds.minX
        var y = bounds.minY
        var line: CGFloat = 0
        for view in subviews {
            let size = view.sizeThatFits(.unspecified)
            if x > bounds.minX, x + size.width > bounds.maxX {
                x = bounds.minX
                y += line + spacing
                line = 0
            }
            view.place(at: CGPoint(x: x, y: y), proposal: .unspecified)
            x += size.width + spacing
            line = max(line, size.height)
        }
    }

    private func arrange(_ width: CGFloat, _ subviews: Subviews) -> (width: CGFloat, height: CGFloat) {
        var x: CGFloat = 0
        var y: CGFloat = 0
        var line: CGFloat = 0
        var widest: CGFloat = 0
        for view in subviews {
            let size = view.sizeThatFits(.unspecified)
            if x > 0, x + size.width > width {
                y += line + spacing
                x = 0
                line = 0
            }
            x += size.width + spacing
            widest = max(widest, x - spacing)
            line = max(line, size.height)
        }
        return (widest, y + line)
    }
}
