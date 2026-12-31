import LanternStore
import LanternSync
import LanternView
import SwiftUI

/// A prompt asked where the chat's message box was, as the Mac docks it. A tool Claude wants to run: what it is, the command (or
/// the change) in its well, a swipe to allow, and Deny and Reply instead as quiet words under it (Reply denies it with your words
/// for Claude). A question: its options, and your own words. What was done stays until the chat takes the dock away and gives the
/// box back; an answer that didn't go brings the swipe back. It can be made small to read the chat behind it.
struct DecisionDock: View {
    let item: PromptItem
    /// The tallest the card may be (see ChatScreen.dockLimit): taller than it, the card scrolls inside itself.
    var limit: CGFloat?
    /// Sends the answer; false when it didn't go.
    let answer: (_ allow: Bool, _ answers: [(String, String)]?, _ message: String?) async -> Bool
    let details: () -> Void
    /// A thread's question docked in its lead's chat: the thread's name, and opening it.
    var from: (title: String, open: () -> Void)?
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @Environment(\.threadIds) private var threadIds
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    /// Kept to its one line, with no way to open it: another ask is being answered under it.
    var folded = false
    @State private var madeSmall = false
    private var small: Bool { madeSmall || folded }
    @State private var replying = false
    @State private var note = ""
    @State private var sent: Bool?
    @State private var tries = 0
    @State private var cardHeight: CGFloat = 0
    @FocusState private var noteFocused: Bool
    /// Whether the note was last typed in at its end. Not asked of the field: one bound to its cursor, made again with its
    /// words (after Back, or a fold), puts the cursor after their first letter.
    @State private var noteAtEnd = true
    /// The question's field that has the keyboard, and the height of the form it is in.
    @State private var typedField: TypedField?
    @State private var formHeight: CGFloat = 0
    /// The tallest the questions are: past it they scroll inside the card.
    private static let formLimit: CGFloat = 360

    var body: some View {
        let view = promptView(item.toolName, item.input)
        // The question's field being typed in, while there is anything to keep in sight for it.
        let field = small || sent != nil ? nil : typedField
        let formRoom = min(formHeight, Self.formLimit)
        let card = VStack(alignment: .leading, spacing: 12) {
            header(view)
            if !small {
                if view.kind == .question {
                    ScrollView {
                        QuestionForm(questions: view.questions, sending: sent != nil, fill: theme.surface, headers: !single(view), typing: { typedField = $0 }) { answers in
                            go(true, answers: answers, message: nil)
                        }
                        .onGeometryChange(for: CGFloat.self) { $0.size.height.rounded() } action: { formHeight = $0 }
                    }
                    .scrollBounceBehavior(.basedOnSize)
                    // Under the last field comes Send; an earlier field is kept at the foot of what shows.
                    .keepingFootInView(field != nil, field: field?.index ?? 0, atEnd: field?.atEnd ?? true,
                                       offset: field.flatMap { $0.last ? nil : max(0, $0.foot - formRoom) },
                                       content: field?.height ?? 0, limit: limit)
                    .frame(maxHeight: Self.formLimit)
                } else {
                    commandBody(view)
                }
            }
        }
        .padding(16)
        .background(theme.raised, in: RoundedRectangle(cornerRadius: 28, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 28, style: .continuous).strokeBorder(theme.accent.opacity(0.5), lineWidth: 1))
        .shadow(color: .black.opacity(0.12), radius: 12, y: 4)
        .padding(.horizontal, 12)
        .padding(.bottom, 6)
        .animation(.calm(.smooth(duration: 0.3)), value: small)
        .animation(.calm(.smooth(duration: 0.3)), value: replying)
        .animation(.calm(.smooth(duration: 0.3)), value: sent)
        // Whole when it fits; when it doesn't (a tall question, a big keyboard, a small or sideways phone, large type) it scrolls
        // inside itself, so no part of it is ever under the bar or out of reach. The card's own height is measured and the scroll
        // view is as tall as it, up to the limit (a ViewThatFits would build the card twice and never settle).
        ScrollView {
            card.onGeometryChange(for: CGFloat.self) { $0.size.height } action: { cardHeight = $0 }
        }
        .scrollBounceBehavior(.basedOnSize)
        // While something is typed in it, the field and the buttons under it stay in sight: the keyboard can leave the card
        // less room than it needs. An earlier question's field has no buttons under it, so it is the field's foot that shows.
        .keepingFootInView(field != nil || (replying && noteFocused && sent == nil), field: field?.index ?? 0,
                           atEnd: field?.atEnd ?? noteAtEnd,
                           offset: field.flatMap { $0.last ? nil : max(0, cardHeight - max(0, formRoom - $0.foot) - min(cardHeight, limit ?? cardHeight)) },
                           content: field?.height ?? cardHeight, limit: limit)
        // Its shadow may spill out of the scroll view, but only while nothing scrolls (clipped, it is what keeps a long card inside).
        .scrollClipDisabled(cardHeight <= (limit ?? .infinity))
        .frame(height: cardHeight > 0 ? min(cardHeight, limit ?? .infinity) : nil)
        // Until it is measured the scroll view would take all the height it is offered, for a frame.
        .opacity(cardHeight > 0 ? 1 : 0)
        // ...and, unseen, it takes no taps either.
        .allowsHitTesting(cardHeight > 0)
        .animation(.calm(.smooth(duration: 0.3)), value: cardHeight)
        .keyboardAfterTurn($noteFocused, down: false)
    }

    @ViewBuilder
    private func header(_ view: PromptView) -> some View {
        if dynamicTypeSize.isAccessibilitySize {
            // At the accessibility sizes the words need the full width: the buttons take a row of their own, above them.
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 14) {
                    Spacer(minLength: 4)
                    actionButton
                    if !folded { collapseButton }
                }
                texts(view)
            }
        } else {
            HStack(alignment: .firstTextBaseline, spacing: 14) {
                texts(view)
                Spacer(minLength: 4)
                actionButton
                if !folded { collapseButton }
            }
        }
    }

    /// The kicker and the title, shared by both header layouts.
    private func texts(_ view: PromptView) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(kicker(view))
                .lineLimit(dynamicTypeSize.isAccessibilitySize ? 2 : 1)
                .font(.lantern(.caption).weight(.bold))
                .tracking(0.6)
                .foregroundStyle(theme.accentInk)
            // One question is asked once: by the form under the header, and here only while the dock is small.
            if !(single(view) && !small) {
                let title = view.kind == .question ? (view.questions.count > 1 ? "Claude has questions" : view.questions.first?.question ?? view.title) : action ?? view.title
                Text(view.kind == .question ? withThreadTitles(title, threadIds) : title)
                    .font(.lantern(.body).weight(.semibold))
                    .foregroundStyle(theme.ink)
                    .lineLimit(small ? 1 : 3)
                    .accessibilityAddTraits(.isHeader)
                    // Cut to a few lines here; the copy is whole.
                    .copies([("Copy", view.questions.count > 1 ? "" : title), ("Copy Card", cardText(item.toolName, item.input, chatProvider: providerAsking(model.sync.state, item.id)))], margin: 10)
            }
        }
    }

    /// The command's well and the actions under it, shared by the plain and the scrolling layout.
    @ViewBuilder
    private func commandBody(_ view: PromptView) -> some View {
        VStack(spacing: 12) {
            if named {
                // An approval's reasons are sentences, not code: the first few here, the rest under Details.
                if let detail = view.detail {
                    // Without its empty lines, so the few that show all say something.
                    Text(detail.split(separator: "\n").joined(separator: "\n"))
                        .font(.lantern(.callout))
                        .foregroundStyle(theme.ink2)
                        .lineLimit(4)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .copies([("Copy", detail), ("Copy Card", cardText(item.toolName, item.input, chatProvider: providerAsking(model.sync.state, item.id)))], margin: 10)
                }
            } else if let preview = diffPreviewOf(item.toolName, item.input) {
                PreviewView(preview: preview)
            } else if let detail = view.detail {
                CommandWell(text: detail, command: view.tag == "Run a command", lines: 5, card: cardText(item.toolName, item.input, chatProvider: providerAsking(model.sync.state, item.id)))
            }
            if replying, sent == nil {
                replyBox
            } else {
                VStack(spacing: 2) {
                    SwipeToAllow(label: named ? "Swipe to approve" : "Swipe to allow", doneLabel: named ? "Approved" : "Allowed", compact: true) { go(true, answers: nil, message: nil) }
                        .id("\(item.id):\(tries)")
                    // Once sent, the row leaves the layout; a denial being sent still says "Denied".
                    if sent != true {
                        HStack(spacing: 18) {
                            QuietAction(label: denyLabel, disabled: sent != nil) {
                                go(false, answers: nil, message: nil)
                            }
                            // Under a named approval the message box is still there to write in.
                            if !named {
                                QuietAction(label: "Reply instead", disabled: sent != nil) {
                                    withAnimation(.calm(.smooth(duration: 0.3))) { replying = true }
                                    noteFocused = true
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    /// An approval Claude asks for by name: pinned over the message box, which stays.
    private var named: Bool { approvalOf(item.toolName, item.input) != nil }

    /// What it asks to do, as a question: "Push the branch?" (the line above it already says it needs an OK).
    private var action: String? {
        approvalOf(item.toolName, item.input).map { $0.action.prefix(1).uppercased() + $0.action.dropFirst() + "?" }
    }

    private var denyLabel: String {
        if named { return sent == false ? "Not approved" : "Don't approve" }
        return sent == false ? (note.isEmpty ? "Denied" : "Replied") : "Deny"
    }

    /// "Open thread" for a docked thread's question, "Details" otherwise.
    @ViewBuilder
    private var actionButton: some View {
        if let from {
            roundButton("arrow.up.right", "Open thread") { from.open() }
        } else {
            Button("Details", action: details)
                .font(.lantern(.footnote).weight(.semibold))
                .foregroundStyle(theme.ink2)
        }
    }

    /// The button that makes the decision small, and back.
    private var collapseButton: some View {
        roundButton(small ? "chevron.up" : "chevron.down", small ? "Show the decision again" : "Make the decision small") {
            madeSmall.toggle()
        }
    }

    /// A round header button: a 30 pt circle, then the 44 pt tap area inside the label (a Button's tap area is its label), and the
    /// extra pulled back outside so the header keeps its shape. 40 pt wide, so the two tap areas only touch.
    private func roundButton(_ icon: String, _ label: String, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(theme.muted)
                .frame(width: 30, height: 30)
                .background(theme.surface, in: Circle())
                .frame(width: 40, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .padding(-7)
    }

    /// A question asked on its own (not one of several).
    private func single(_ view: PromptView) -> Bool {
        view.kind == .question && view.questions.count == 1
    }

    /// "CLAUDE ASKS", with a lone question's short header after it ("CLAUDE ASKS · DOT FIX"), so the form under it needn't
    /// repeat it; "CLAUDE WANTS TO RUN"; "NEEDS YOUR OK".
    private func kicker(_ view: PromptView) -> String {
        guard view.kind == .question else { return view.tag == "Run a command" ? "CLAUDE WANTS TO RUN" : "NEEDS YOUR OK" }
        let who = from.map { "\($0.title.uppercased()) ASKS" } ?? "CLAUDE ASKS"
        let header = single(view) ? view.questions[0].header.trimmingCharacters(in: .whitespaces) : ""
        return header.isEmpty ? who : "\(who) · \(header.uppercased())"
    }

    private var replyBox: some View {
        VStack(spacing: 10) {
            TextField("Tell Claude what to do instead", text: $note, axis: .vertical)
                .font(.lantern(.callout))
                .lineLimit(1 ... 5)
                .focused($noteFocused)
                .onChange(of: note) { old, new in noteAtEnd = changedAtEnd(from: old, to: new) }
                .padding(.horizontal, 14)
                .padding(.vertical, 12)
                .background(theme.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(note.isEmpty ? .clear : theme.accent, lineWidth: 1.5))
            HStack(spacing: 18) {
                QuietAction(label: "Back") { withAnimation(.calm(.smooth(duration: 0.3))) { replying = false } }
                Button {
                    go(false, answers: nil, message: note.trimmingCharacters(in: .whitespacesAndNewlines))
                } label: {
                    Text("Send")
                        .font(.lantern(.callout).weight(.semibold))
                        .foregroundStyle(theme.onAccent)
                        .padding(.horizontal, 22)
                        .frame(minHeight: 40)
                        .background(theme.accent, in: Capsule())
                }
                .buttonStyle(.plain)
                .disabled(note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
        }
    }

    private func go(_ allow: Bool, answers: [(String, String)]?, message: String?) {
        guard sent == nil else { return }
        sent = allow
        if message != nil { replying = false }
        Task {
            if await !answer(allow, answers, message) {
                sent = nil
                tries += 1
            }
        }
    }
}
